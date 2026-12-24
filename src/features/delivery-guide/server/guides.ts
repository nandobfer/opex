import { randomUUID } from "node:crypto"
import { DomainError } from "@/lib/api/route"
import { runAfterResponse } from "@/lib/after-response"
import { AcaoAuditoria, recordAudit } from "@/lib/db"
import { AgenticWorkbench, type IAgenticWorkbench } from "@/lib/db/models/Agentic"
import { getLocalUser } from "@/lib/local-user"
import { loggerFor } from "@/lib/logger"
import type { WorkbenchStage } from "@/features/agentic/constants"
import { resolveGuideAgent } from "@/features/agentic/logic"
import { PLUGIN_BASE_BRANCH } from "@/features/agentic/plugin-flow"
import { worktreePathFor } from "@/features/agentic/prompts"
import { loadCentral, publishAgentic } from "@/features/agentic/server/centrals"
import { loadAgenticSettings } from "@/features/agentic/server/settings"
import { withTimeout } from "@/features/architect-agent/server/generate"
import { isBeatStale } from "@/features/routine-agents/heartbeat-rules"
import { getOpencodeClient } from "@nandobfer/integracoes/modules/integrations/ia/ai/opencode-client"
import { DELIVERY_GUIDE_AUDIT_ENTITY, DELIVERY_GUIDE_MAX_AUTO_ATTEMPTS, DELIVERY_GUIDE_REVISION_TIMEOUT_MS, DELIVERY_GUIDE_TAB_STAGES } from "../constants"
import type { DeliveryGuideDto } from "../types"
import { isPreviousGuide } from "../view-state"
import { removeLeftoverSessions, runDeliveryGuide, type GuideRunContext } from "./generate"
import { DeliveryGuide, deliveryGuideDb, type IDeliveryGuide } from "./models"
import { abortWorkbenchRuns, withGuideLock } from "./registry"
import { EMPTY_REVISION, readRevision, type CodeRevision } from "./revision"

/** Guia da entrega de uma mesa (SOMENTE servidor): um guia por versão do código. */

const log = loggerFor({ module: "delivery-guide" })
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 300)
const isDuplicate = (error: unknown) => typeof error === "object" && error !== null && (error as { code?: unknown }).code === 11000

/** Etapas em que o worktree já pode ter saído: só dá para usar a versão guardada no guia. */
const CLOSED_STAGES: readonly string[] = ["finishing", "done"]

const beatOf = (guide: IDeliveryGuide) => (guide.heartbeatAt > guide.startedAt ? guide.heartbeatAt : guide.startedAt)
const isRunning = (guide: IDeliveryGuide) => guide.state === "generating" && !isBeatStale(beatOf(guide), new Date())

async function setPointer(doc: IAgenticWorkbench, pointer: { id: string | null; error: string | null }): Promise<void> {
    await AgenticWorkbench.updateOne({ _id: doc._id }, { $set: { deliveryGuide: { ...pointer, checkedAt: new Date() } } }, { timestamps: false })
    await publishAgentic({ centralId: doc.centralId, workbenchId: String(doc._id), taskId: doc.taskId })
}

interface Prepared {
    guide: IDeliveryGuide
    context: GuideRunContext
}

/**
 * Confere a versão do código e decide: reaproveita o guia dela (pronto ou em geração) ou reserva uma geração,
 * que substitui a da versão anterior. Devolve a geração reservada (quem chama a executa) ou `null`.
 */
async function prepareGuide(workbenchId: string, manual: boolean): Promise<Prepared | null> {
    return withGuideLock(workbenchId, async () => {
        const doc = await AgenticWorkbench.findById(workbenchId).lean()
        if (!doc || doc.deletionRequestedAt) return null
        const { config } = await loadCentral(doc.centralId)
        const { settings } = await loadAgenticSettings()
        const plugin = doc.kind === "plugin"
        const worktree = doc.worktreePath || (plugin ? null : worktreePathFor(config, doc.taskCode))
        const current = doc.deliveryGuide?.id ? await DeliveryGuide.findById(doc.deliveryGuide.id).lean() : null

        let revision: CodeRevision
        if (CLOSED_STAGES.includes(doc.stage)) {
            if (!manual || !current) return null
            revision = { fingerprint: current.fingerprint, tree: current.tree, base: current.base }
        } else {
            try {
                if (!worktree) throw new Error("A mesa ainda não tem código para conferir")
                const signal = AbortSignal.timeout(DELIVERY_GUIDE_REVISION_TIMEOUT_MS + 30_000)
                revision = await readRevision(await withTimeout(getOpencodeClient(), "O OpenCode", signal), { directory: plugin ? worktree : config.sessionDirectory, worktree, baseRef: `origin/${plugin ? PLUGIN_BASE_BRANCH : config.git.baseBranch}` }, signal)
            } catch (error) {
                log.warn({ err: errorText(error), workbenchId }, "[guia] não foi possível conferir a versão do código")
                await setPointer(doc, { id: doc.deliveryGuide?.id ?? null, error: errorText(error) })
                return null
            }
        }

        const existing = await DeliveryGuide.findOne({ workbenchId, fingerprint: revision.fingerprint }).lean()
        // Outra versão em geração na mesa: a resposta dela não serve mais.
        abortWorkbenchRuns(workbenchId, existing?.runId)
        await DeliveryGuide.updateMany({ workbenchId, state: "generating", fingerprint: { $ne: revision.fingerprint } }, { $set: { state: "superseded", finishedAt: new Date() } })

        const reusable = existing && (existing.state === "done" || existing.state === "empty" || isRunning(existing) || (!manual && existing.state !== "superseded" && existing.autoAttempts >= DELIVERY_GUIDE_MAX_AUTO_ATTEMPTS))
        if (reusable) {
            await setPointer(doc, { id: String(existing._id), error: null })
            return null
        }

        const now = new Date()
        const empty = revision.fingerprint === EMPTY_REVISION
        const agent = resolveGuideAgent(settings, config)
        const reservation = {
            tree: revision.tree,
            base: revision.base,
            state: empty ? ("empty" as const) : ("generating" as const),
            items: [],
            error: null,
            model: empty ? null : agent.model,
            runId: randomUUID(),
            // Substituída no meio não é falha: não gasta outra tentativa.
            autoAttempts: manual ? 0 : (existing?.autoAttempts ?? 0) + (existing?.state === "superseded" && existing.autoAttempts > 0 ? 0 : 1),
            heartbeatAt: now,
            startedAt: now,
            finishedAt: empty ? now : null,
        }
        let guide: IDeliveryGuide | null
        try {
            guide = existing
                ? await DeliveryGuide.findOneAndUpdate({ _id: existing._id, runId: existing.runId }, { $set: reservation }, { returnDocument: "after" }).lean()
                : ((await DeliveryGuide.create({ ...reservation, workbenchId, taskId: doc.taskId, taskCode: doc.taskCode, fingerprint: revision.fingerprint })) as IDeliveryGuide)
        } catch (error) {
            // Outra instância reservou a mesma versão no mesmo instante: vale a dela.
            if (!isDuplicate(error)) throw error
            guide = null
        }
        if (!guide) {
            const winner = await DeliveryGuide.findOne({ workbenchId, fingerprint: revision.fingerprint }).lean()
            if (winner) await setPointer(doc, { id: String(winner._id), error: null })
            return null
        }
        await setPointer(doc, { id: String(guide._id), error: null })
        if (empty) return null
        const plan = doc.plans?.[(doc.approvedPlanVersion ?? doc.plans.length) - 1]?.text ?? null
        const directories = [...new Set([plugin ? worktree : config.sessionDirectory, worktree].filter((value): value is string => Boolean(value)))]
        return { guide, context: { centralId: doc.centralId, directories, agent, instructions: config.instructions.guide, plan, title: doc.taskTitle, plugin } }
    })
}

/** Gatilho automático (prévia e PR): nunca lança nem segura quem chamou. */
export async function ensureDeliveryGuide(workbenchId: string): Promise<void> {
    try {
        await deliveryGuideDb()
        const prepared = await prepareGuide(workbenchId, false)
        if (prepared) await runDeliveryGuide(prepared.guide, prepared.context)
    } catch (error) {
        log.error({ err: errorText(error), workbenchId }, "[guia] falha no gatilho do guia da entrega")
    }
}

function toDto(doc: IAgenticWorkbench, guide: IDeliveryGuide | null): DeliveryGuideDto {
    const pointer = doc.deliveryGuide ?? null
    const stage = doc.stage as WorkbenchStage
    const stored = !guide || (guide.state === "empty" && pointer?.error) ? (pointer?.error ? "failed" : "none") : guide.state === "superseded" || (guide.state === "generating" && !isRunning(guide)) ? "interrupted" : guide.state
    const previous = Boolean(guide && pointer && !CLOSED_STAGES.includes(stage) && isPreviousGuide({ stage, turnStartedAt: doc.turnStartedAt, pointer }))
    const settled = (stored === "done" || stored === "empty") && !pointer?.error
    const canGenerate = !doc.deletionRequestedAt && stored !== "generating" && !settled && DELIVERY_GUIDE_TAB_STAGES.includes(stage) && (!CLOSED_STAGES.includes(stage) || Boolean(guide))
    return {
        state: stored,
        previous,
        items: guide?.state === "done" ? guide.items : [],
        error: pointer?.error ?? guide?.error ?? null,
        model: guide?.model ?? null,
        startedAt: guide?.startedAt ? new Date(guide.startedAt).toISOString() : null,
        finishedAt: guide?.finishedAt ? new Date(guide.finishedAt).toISOString() : null,
        canGenerate,
    }
}

export async function getDeliveryGuide(workbenchId: string): Promise<DeliveryGuideDto> {
    await deliveryGuideDb()
    const doc = await AgenticWorkbench.findById(workbenchId).lean()
    if (!doc) throw new DomainError(404, "Mesa de trabalho não encontrada", "WORKBENCH_NOT_FOUND")
    const guide = doc.deliveryGuide?.id ? await DeliveryGuide.findById(doc.deliveryGuide.id).lean() : null
    return toDto(doc, guide)
}

/** Gerar / Tentar novamente (pedido do dono): reserva na hora e gera depois da resposta. */
export async function requestDeliveryGuide(workbenchId: string): Promise<DeliveryGuideDto> {
    const before = await getDeliveryGuide(workbenchId)
    if (!before.canGenerate) throw new DomainError(409, before.state === "generating" ? "O guia já está sendo gerado" : "O guia não pode ser gerado nesta etapa da mesa", "DELIVERY_GUIDE_UNAVAILABLE")
    const prepared = await prepareGuide(workbenchId, true)
    if (prepared) {
        await recordAudit({ userId: getLocalUser().id, entidade: DELIVERY_GUIDE_AUDIT_ENTITY, entidadeId: String(prepared.guide._id), acao: AcaoAuditoria.ATUALIZAR, antes: { estado: before.state }, depois: { tarefa: prepared.guide.taskCode, estado: "generating" } })
        runAfterResponse("delivery-guide", () => runDeliveryGuide(prepared.guide, prepared.context))
    }
    return getDeliveryGuide(workbenchId)
}

/** Exclusão da mesa: encerra a geração, exclui as sessões e apaga os guias. */
export async function cleanupDeliveryGuides(workbenchId: string): Promise<void> {
    await deliveryGuideDb()
    await withGuideLock(workbenchId, async () => {
        abortWorkbenchRuns(workbenchId)
        await DeliveryGuide.updateMany({ workbenchId, state: "generating" }, { $set: { state: "superseded", finishedAt: new Date() } })
        if (await DeliveryGuide.exists({ workbenchId, "sessions.0": { $exists: true } })) {
            const signal = AbortSignal.timeout(30_000)
            await withTimeout(getOpencodeClient(), "O OpenCode", signal)
                .then((client) => removeLeftoverSessions(client, workbenchId))
                .catch((error: unknown) => log.warn({ err: errorText(error), workbenchId }, "[guia] sessões do guia não excluídas"))
        }
        await DeliveryGuide.deleteMany({ workbenchId })
    })
}
