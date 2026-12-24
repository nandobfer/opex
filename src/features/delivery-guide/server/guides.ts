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
import { DELIVERY_GUIDE_AUDIT_ENTITY, DELIVERY_GUIDE_CHECK_STALE_MS, DELIVERY_GUIDE_MAX_AUTO_ATTEMPTS, DELIVERY_GUIDE_REVISION_TIMEOUT_MS, DELIVERY_GUIDE_TAB_STAGES } from "../constants"
import type { DeliveryGuideDto } from "../types"
import { isPreviousGuide } from "../view-state"
import { removeLeftoverSessions, runDeliveryGuide, type GuideRunContext } from "./generate"
import { DeliveryGuide, deliveryGuideDb, type IDeliveryGuide } from "./models"
import { abortWorkbenchRuns, withGuideLock } from "./registry"
import { EMPTY_REVISION, isRecoverablePr, readPublishedRevision, readRevision, type CodeRevision } from "./revision"

/** Guia da entrega de uma mesa (SOMENTE servidor): um guia por versão do código. */

const log = loggerFor({ module: "delivery-guide" })
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 300)
const isDuplicate = (error: unknown) => typeof error === "object" && error !== null && (error as { code?: unknown }).code === 11000

/** Etapas em que o worktree já pode ter saído: a versão vem do guia guardado ou do PR publicado. */
const CLOSED_STAGES: readonly string[] = ["finishing", "done"]

const beatOf = (guide: IDeliveryGuide) => (guide.heartbeatAt > guide.startedAt ? guide.heartbeatAt : guide.startedAt)
const isRunning = (guide: IDeliveryGuide) => guide.state === "generating" && !isBeatStale(beatOf(guide), new Date())

/** O guia guardado vale para a versão da mesa: a última conferência terminou e nenhuma versão saiu depois dela. */
const isSettled = (pointer: IAgenticWorkbench["deliveryGuide"], ticket: number): boolean => Boolean(pointer?.id && !pointer.error && pointer.ticket === ticket)
/** Mesa encerrada sem guia válido: a versão ainda pode ser lida do PR ou, com a limpeza concluída, do worktree. */
const isRecoverable = (doc: IAgenticWorkbench): boolean => isRecoverablePr(doc.pr) || (doc.stage === "done" && Boolean(doc.worktreePath))

/**
 * Abre uma conferência: recebe o próximo número da mesa ANTES de ler o código. Quem começou a ler por último é quem
 * pode ter visto a versão mais nova, então só o número mais alto grava (vale também entre processos).
 */
const openCheck = (workbenchId: string): Promise<IAgenticWorkbench | null> =>
    AgenticWorkbench.findOneAndUpdate({ _id: workbenchId, deletionRequestedAt: null }, { $inc: { guideTicket: 1 }, $set: { guideRequestedAt: new Date() } }, { returnDocument: "after", timestamps: false }).lean()

/** Grava a referência da mesa se esta ainda for a última conferência pedida; `false` = outra mais nova assumiu. */
async function setPointer(doc: IAgenticWorkbench, pointer: { id: string | null; error: string | null }): Promise<boolean> {
    const ticket = doc.guideTicket ?? 0
    const result = await AgenticWorkbench.updateOne({ _id: doc._id, guideTicket: ticket }, { $set: { deliveryGuide: { ...pointer, ticket, checkedAt: new Date() } } }, { timestamps: false })
    if (result.matchedCount === 0) return false
    await publishAgentic({ centralId: doc.centralId, workbenchId: String(doc._id), taskId: doc.taskId })
    return true
}

/** Encerra as gerações de outras versões, só as de conferências anteriores a esta. */
async function retireOthers(workbenchId: string, ticket: number, keep: IDeliveryGuide): Promise<void> {
    abortWorkbenchRuns(workbenchId, keep.runId)
    await DeliveryGuide.updateMany({ workbenchId, state: "generating", fingerprint: { $ne: keep.fingerprint }, ticket: { $lt: ticket } }, { $set: { state: "superseded", finishedAt: new Date() } })
}

interface Prepared {
    guide: IDeliveryGuide
    context: GuideRunContext
}

type CentralConfig = Awaited<ReturnType<typeof loadCentral>>["config"]

/** Versão do código da mesa: do worktree ou, com ela encerrada, da referência guardada ou do PR publicado. */
async function revisionOf(doc: IAgenticWorkbench, config: CentralConfig, worktree: string | null, current: IDeliveryGuide | null): Promise<CodeRevision> {
    const plugin = doc.kind === "plugin"
    const baseRef = `origin/${plugin ? PLUGIN_BASE_BRANCH : config.git.baseBranch}`
    const closed = CLOSED_STAGES.includes(doc.stage)
    // A conferência atual já somou 1 ao número da mesa.
    if (closed && current && isSettled(doc.deliveryGuide, (doc.guideTicket ?? 0) - 1)) return { fingerprint: current.fingerprint, tree: current.tree, base: current.base }
    const signal = AbortSignal.timeout(DELIVERY_GUIDE_REVISION_TIMEOUT_MS + 30_000)
    if (closed && isRecoverablePr(doc.pr)) return readPublishedRevision(await withTimeout(getOpencodeClient(), "O OpenCode", signal), { directory: config.sessionDirectory, baseRef, pr: doc.pr }, signal)
    // Em "Finalizando" o worktree pode estar sendo apagado: lê-lo daria uma versão pela metade.
    if (closed && doc.stage !== "done") throw new Error("A mesa está sendo finalizada")
    if (!worktree) throw new Error("A mesa ainda não tem código para conferir")
    return readRevision(await withTimeout(getOpencodeClient(), "O OpenCode", signal), { directory: plugin ? worktree : config.sessionDirectory, worktree, baseRef }, signal)
}

/**
 * Confere a versão do código e decide: reaproveita o guia dela (pronto ou em geração) ou reserva uma geração,
 * que substitui a da versão anterior. Devolve a geração reservada (quem chama a executa) ou `null`.
 */
async function prepareGuide(workbenchId: string, manual: boolean): Promise<Prepared | null> {
    return withGuideLock(workbenchId, async () => {
        const doc = await openCheck(workbenchId)
        if (!doc) return null
        const ticket = doc.guideTicket ?? 0
        const { config } = await loadCentral(doc.centralId)
        const { settings } = await loadAgenticSettings()
        const plugin = doc.kind === "plugin"
        const worktree = doc.worktreePath || (plugin ? null : worktreePathFor(config, doc.taskCode))
        const current = doc.deliveryGuide?.id ? await DeliveryGuide.findById(doc.deliveryGuide.id).lean() : null

        let revision: CodeRevision
        try {
            revision = await revisionOf(doc, config, worktree, current)
        } catch (error) {
            log.warn({ err: errorText(error), workbenchId }, "[guia] não foi possível conferir a versão do código")
            await setPointer(doc, { id: doc.deliveryGuide?.id ?? null, error: errorText(error) })
            return null
        }

        const reusable = (guide: IDeliveryGuide) =>
            (guide.state === "done" && !(manual && guide.omitted > 0)) || guide.state === "empty" || isRunning(guide) || (!manual && guide.state !== "superseded" && guide.autoAttempts >= DELIVERY_GUIDE_MAX_AUTO_ATTEMPTS)

        // Outra instância pode mexer no mesmo guia entre a leitura e a gravação: relê e decide de novo.
        for (let round = 0; round < 3; round += 1) {
            const existing = await DeliveryGuide.findOne({ workbenchId, fingerprint: revision.fingerprint }).lean()
            // Uma conferência mais nova já decidiu sobre esta versão: esta não reserva nem descarta nada por cima dela.
            if (existing && existing.ticket > ticket) return null
            if (existing && reusable(existing)) {
                const kept = await DeliveryGuide.updateOne({ _id: existing._id, runId: existing.runId, state: existing.state }, { $max: { ticket } })
                if (kept.matchedCount === 0) continue
                if (await setPointer(doc, { id: String(existing._id), error: null })) await retireOthers(workbenchId, ticket, existing)
                return null
            }

            const now = new Date()
            const empty = revision.fingerprint === EMPTY_REVISION
            const agent = resolveGuideAgent(settings, config)
            const reservation = {
                tree: revision.tree,
                base: revision.base,
                state: empty ? ("empty" as const) : ("generating" as const),
                // Só um guia incompleto da MESMA versão tem itens aqui: voltam a valer se a nova tentativa falhar.
                items: existing?.items ?? [],
                omitted: existing?.omitted ?? 0,
                error: null,
                model: empty ? null : agent.model,
                runId: randomUUID(),
                // Substituída no meio não é falha: não gasta outra tentativa.
                autoAttempts: manual ? 0 : (existing?.autoAttempts ?? 0) + (existing?.state === "superseded" && existing.autoAttempts > 0 ? 0 : 1),
                ticket,
                heartbeatAt: now,
                startedAt: now,
                finishedAt: empty ? now : null,
            }
            let guide: IDeliveryGuide | null
            try {
                guide = existing
                    ? await DeliveryGuide.findOneAndUpdate({ _id: existing._id, runId: existing.runId, state: existing.state }, { $set: reservation }, { returnDocument: "after" }).lean()
                    : ((await DeliveryGuide.create({ ...reservation, workbenchId, taskId: doc.taskId, taskCode: doc.taskCode, fingerprint: revision.fingerprint })) as IDeliveryGuide)
            } catch (error) {
                // Outra instância reservou a mesma versão no mesmo instante: vale a dela.
                if (!isDuplicate(error)) throw error
                guide = null
            }
            if (!guide) continue
            if (!(await setPointer(doc, { id: String(guide._id), error: null }))) {
                // Uma conferência mais nova assumiu a mesa. A reserva só é descartada se ela ainda não a adotou (o número é o desta).
                await DeliveryGuide.updateOne({ _id: guide._id, runId: reservation.runId, ticket }, { $set: { state: "superseded", finishedAt: new Date() } })
                // Se foi adotada, continua em geração: a mais nova aponta para esta geração e não a executa. Quem a reservou continua sendo quem executa.
                guide = await DeliveryGuide.findOneAndUpdate({ _id: guide._id, runId: reservation.runId, state: "generating" }, { $set: { heartbeatAt: new Date() } }, { returnDocument: "after" }).lean()
                if (!guide) return null
            } else await retireOthers(workbenchId, ticket, guide)
            if (empty) return null
            const plan = doc.plans?.[(doc.approvedPlanVersion ?? doc.plans.length) - 1]?.text ?? null
            const directories = [...new Set([plugin ? worktree : config.sessionDirectory, worktree].filter((value): value is string => Boolean(value)))]
            return { guide, context: { centralId: doc.centralId, directories, agent, instructions: config.instructions.guide, plan, title: doc.taskTitle, plugin } }
        }
        await setPointer(doc, { id: doc.deliveryGuide?.id ?? null, error: "Outra conferência estava em andamento" })
        return null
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
    const ticket = doc.guideTicket ?? 0
    const pending = ticket !== (pointer?.ticket ?? 0)
    const checking = pending && Date.now() - new Date(doc.guideRequestedAt ?? 0).getTime() < DELIVERY_GUIDE_CHECK_STALE_MS
    const checkError = pending ? (checking ? null : "A conferência da versão foi interrompida") : (pointer?.error ?? null)
    const own = !guide ? "none" : guide.state === "superseded" || (guide.state === "generating" && !isRunning(guide)) ? "interrupted" : guide.state
    // Sem itens para mostrar, vale a conferência: em andamento, é a geração começando; com erro, é a falha.
    const state = own === "done" || own === "generating" ? own : checking ? "generating" : checkError && (own === "none" || own === "empty") ? "failed" : own
    const settled = isSettled(pointer, ticket)
    const complete = settled && (own === "empty" || (own === "done" && !guide?.omitted))
    const canGenerate = !doc.deletionRequestedAt && state !== "generating" && !checking && !complete && DELIVERY_GUIDE_TAB_STAGES.includes(stage) && (!CLOSED_STAGES.includes(stage) || settled || isRecoverable(doc))
    return {
        state,
        ticket,
        previous: Boolean(guide && pointer && isPreviousGuide({ stage, turnStartedAt: doc.turnStartedAt, pointer, ticket })),
        checking,
        items: state === "done" ? (guide?.items ?? []) : [],
        omitted: state === "done" ? (guide?.omitted ?? 0) : 0,
        error: checkError ?? guide?.error ?? null,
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
