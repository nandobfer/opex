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
import { DELIVERY_GUIDE_AUDIT_ENTITY, DELIVERY_GUIDE_CHECK_STALE_MS, DELIVERY_GUIDE_PREVIEW_READ_TIMEOUT_MS, DELIVERY_GUIDE_REVISION_TIMEOUT_MS, DELIVERY_GUIDE_TAB_STAGES } from "../constants"
import type { DeliveryGuideDto } from "../types"
import { isOutdatedGuide, isPreviousGuide } from "../view-state"
import { removeLeftoverSessions, runDeliveryGuide, type GuideRunContext } from "./generate"
import { DeliveryGuide, deliveryGuideDb, type IDeliveryGuide } from "./models"
import { abortWorkbenchRuns, withGuideLock } from "./registry"
import { EMPTY_REVISION, isRecoverablePr, readPublishedRevision, readRevision, type CodeRevision } from "./revision"

/**
 * Guia da entrega de uma mesa (SOMENTE servidor). O agente roda sozinho uma única vez por mesa, no início da entrega;
 * depois disso só o dono pede outra geração. A versão do código continua sendo conferida (só leitura do git), para
 * avisar quando o guia é de uma versão anterior.
 */

const log = loggerFor({ module: "delivery-guide" })
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 300)
const isDuplicate = (error: unknown) => typeof error === "object" && error !== null && (error as { code?: unknown }).code === 11000

/** Etapas em que o worktree já pode ter saído: a versão vem da última conferência ou do PR publicado. */
const CLOSED_STAGES: readonly string[] = ["finishing", "done"]

const beatOf = (guide: IDeliveryGuide) => (guide.heartbeatAt > guide.startedAt ? guide.heartbeatAt : guide.startedAt)
const isRunning = (guide: IDeliveryGuide) => guide.state === "generating" && !isBeatStale(beatOf(guide), new Date())

/** A versão da mesa é conhecida: a última conferência terminou e nenhuma versão saiu depois dela. */
const isChecked = (pointer: IAgenticWorkbench["deliveryGuide"], ticket: number): boolean => Boolean(pointer && (pointer.version || pointer.id) && !pointer.error && pointer.ticket === ticket)
/** Plugin de mesa encerrada: o repositório saiu com a pasta de trabalho, e a versão guardada no banco é a fonte. */
const isStoredPlugin = (doc: IAgenticWorkbench): boolean => doc.kind === "plugin" && CLOSED_STAGES.includes(doc.stage) && Boolean(doc.plugin?.pluginId && doc.plugin.draftVersionId)
/** Mesa encerrada: o código da versão ainda pode ser lido (no repositório, do PR ou, com a limpeza concluída, do worktree)? */
function isRecoverable(doc: IAgenticWorkbench, known: boolean): boolean {
    if (doc.kind === "plugin") return isStoredPlugin(doc)
    return known || isRecoverablePr(doc.pr) || (doc.stage === "done" && Boolean(doc.worktreePath))
}
const pluginFlow = () => import("@/features/agentic/server/plugin-workflow")

const publish = (doc: IAgenticWorkbench): Promise<void> => publishAgentic({ centralId: doc.centralId, workbenchId: String(doc._id), taskId: doc.taskId })

/**
 * Abre uma conferência: recebe o próximo número da mesa ANTES de ler o código. Quem começou a ler por último é quem
 * pode ter visto a versão mais nova, então só o número mais alto grava (vale também entre processos).
 *
 * Com `autoRun`, a mesma gravação gasta a execução automática da mesa, se ela ainda estiver livre e não houver guia. Ela
 * é gasta antes de tudo e nunca volta: falha ou queda do processo não liberam outra.
 */
async function openCheck(workbenchId: string, autoRun: boolean): Promise<{ doc: IAgenticWorkbench | null; claimed: boolean }> {
    const now = new Date()
    // O MongoDB recusa gravar `deliveryGuide.campo` quando o pai é nulo.
    await AgenticWorkbench.updateOne({ _id: workbenchId, deliveryGuide: null }, { $set: { deliveryGuide: { id: null, ticket: 0, checkedAt: now, error: null, version: null } } }, { timestamps: false })
    const open = (filter: Record<string, unknown>, set: Record<string, unknown>): Promise<IAgenticWorkbench | null> =>
        AgenticWorkbench.findOneAndUpdate({ _id: workbenchId, deletionRequestedAt: null, ...filter }, { $inc: { guideTicket: 1 }, $set: { guideRequestedAt: now, ...set } }, { returnDocument: "after", timestamps: false }).lean()
    const claimed = autoRun ? await open({ guideAutoRun: null, "deliveryGuide.id": null }, { guideAutoRun: { at: now, error: null } }) : null
    if (!claimed) return { doc: await open({}, {}), claimed: false }
    await publish(claimed)
    return { doc: claimed, claimed: true }
}

/** Grava o resultado da conferência se esta ainda for a última pedida. Nunca troca o guia nem encerra uma geração. */
async function saveCheck(doc: IAgenticWorkbench, result: { version: CodeRevision } | { error: string }): Promise<void> {
    const ticket = doc.guideTicket ?? 0
    const outcome = "error" in result ? { "deliveryGuide.error": result.error } : { "deliveryGuide.error": null, "deliveryGuide.version": result.version }
    const saved = await AgenticWorkbench.updateOne({ _id: doc._id, guideTicket: ticket }, { $set: { "deliveryGuide.ticket": ticket, "deliveryGuide.checkedAt": new Date(), ...outcome } }, { timestamps: false })
    if (saved.matchedCount > 0) await publish(doc)
}

/**
 * Troca o guia da mesa se nenhum pedido de geração mais novo já o trocou, em qualquer ordem de gravação. O número do pedido é
 * o da conferência que o abriu, mas só a geração o grava em `request`: conferências mais novas não impedem a troca.
 */
async function setGuide(doc: IAgenticWorkbench, guideId: string): Promise<boolean> {
    const request = doc.guideTicket ?? 0
    const result = await AgenticWorkbench.updateOne(
        { _id: doc._id, $or: [{ "deliveryGuide.request": null }, { "deliveryGuide.request": { $lt: request } }] },
        { $set: { "deliveryGuide.id": guideId, "deliveryGuide.request": request } },
        { timestamps: false },
    )
    if (result.matchedCount === 0) return false
    await publish(doc)
    return true
}

/** Encerra as gerações de outras versões, só as de pedidos anteriores a este. */
async function retireOthers(workbenchId: string, ticket: number, keep: IDeliveryGuide): Promise<void> {
    abortWorkbenchRuns(workbenchId, keep.runId)
    await DeliveryGuide.updateMany({ workbenchId, state: "generating", fingerprint: { $ne: keep.fingerprint }, ticket: { $lt: ticket } }, { $set: { state: "superseded", finishedAt: new Date() } })
}

interface Prepared {
    guide: IDeliveryGuide
    context: GuideRunContext
    /** Repositório temporário do plugin, removido quando a geração termina. */
    restored: string | null
}

type CentralConfig = Awaited<ReturnType<typeof loadCentral>>["config"]

interface CheckedVersion {
    config: CentralConfig
    worktree: string | null
    /** Repositório temporário remontado para esta leitura (plugin de mesa encerrada). */
    restored: string | null
    revision: CodeRevision
}

const baseRefOf = (doc: IAgenticWorkbench, config: CentralConfig) => `origin/${doc.kind === "plugin" ? PLUGIN_BASE_BRANCH : config.git.baseBranch}`
const worktreeOf = (doc: IAgenticWorkbench, config: CentralConfig) => doc.worktreePath || (doc.kind === "plugin" ? null : worktreePathFor(config, doc.taskCode))

async function readWorktree(doc: IAgenticWorkbench, config: CentralConfig, worktree: string | null, signal: AbortSignal): Promise<CodeRevision> {
    if (!worktree) throw new Error("A mesa ainda não tem código para conferir")
    const client = await withTimeout(getOpencodeClient(), "O OpenCode", signal)
    return readRevision(client, { directory: doc.kind === "plugin" ? worktree : config.sessionDirectory, worktree, baseRef: baseRefOf(doc, config) }, signal)
}

/** Impressão digital do código que a prévia está para publicar, ou `null` se não deu para ler no prazo. Nunca lança. */
export async function readPreviewFingerprint(workbenchId: string): Promise<string | null> {
    const signal = AbortSignal.timeout(DELIVERY_GUIDE_PREVIEW_READ_TIMEOUT_MS)
    const read = async (): Promise<string | null> => {
        await deliveryGuideDb()
        const doc = await AgenticWorkbench.findById(workbenchId).lean()
        if (!doc) return null
        const { config } = await loadCentral(doc.centralId)
        return (await readWorktree(doc, config, worktreeOf(doc, config), signal)).fingerprint
    }
    try {
        return await withTimeout(read(), "A leitura da versão da prévia", signal)
    } catch (error) {
        log.warn({ err: errorText(error), workbenchId }, "[guia] não foi possível identificar a versão da prévia")
        return null
    }
}

/** Versão do código da mesa: do worktree ou, com ela encerrada, da última conferência ou do PR publicado. */
async function revisionOf(doc: IAgenticWorkbench, config: CentralConfig, worktree: string | null): Promise<CodeRevision> {
    const closed = CLOSED_STAGES.includes(doc.stage)
    // A conferência atual já somou 1 ao número da mesa.
    if (closed && isChecked(doc.deliveryGuide, (doc.guideTicket ?? 0) - 1)) {
        // Referência anterior à OPE-285: a versão conferida era sempre a do guia.
        const known = doc.deliveryGuide?.version ?? (await DeliveryGuide.findById(doc.deliveryGuide!.id).lean())
        if (known) return { fingerprint: known.fingerprint, tree: known.tree, base: known.base }
    }
    const signal = AbortSignal.timeout(DELIVERY_GUIDE_REVISION_TIMEOUT_MS + 30_000)
    if (closed && isRecoverablePr(doc.pr)) return readPublishedRevision(await withTimeout(getOpencodeClient(), "O OpenCode", signal), { directory: config.sessionDirectory, baseRef: baseRefOf(doc, config), pr: doc.pr }, signal)
    // Em "Finalizando" o worktree pode estar sendo apagado: lê-lo daria uma versão pela metade.
    if (closed && doc.stage !== "done") throw new Error("A mesa está sendo finalizada")
    return readWorktree(doc, config, worktree, signal)
}

/** Lê a versão do código e grava o resultado na mesa. Só leitura do git: nenhum caminho daqui chama o agente. */
async function checkVersion(doc: IAgenticWorkbench): Promise<CheckedVersion | { error: string }> {
    let restored: string | null = null
    try {
        const { config } = await loadCentral(doc.centralId)
        if (isStoredPlugin(doc)) restored = await (await pluginFlow()).restorePluginRepository(doc, config)
        const worktree = restored ?? worktreeOf(doc, config)
        const revision = restored ? await readWorktree(doc, config, restored, AbortSignal.timeout(DELIVERY_GUIDE_REVISION_TIMEOUT_MS + 30_000)) : await revisionOf(doc, config, worktree)
        await saveCheck(doc, { version: revision })
        return { config, worktree, restored, revision }
    } catch (error) {
        await dropRestored(restored)
        log.warn({ err: errorText(error), workbenchId: String(doc._id) }, "[guia] não foi possível conferir a versão do código")
        await saveCheck(doc, { error: errorText(error) })
        return { error: errorText(error) }
    }
}

async function dropRestored(directory: string | null): Promise<void> {
    if (directory) await (await pluginFlow()).removePluginWorkDir(directory)
}

/** Confere a versão e a entrega a `reserve`; o repositório temporário só continua se uma geração for usá-lo. */
async function withCheckedVersion(doc: IAgenticWorkbench, reserve: (checked: CheckedVersion | { error: string }) => Promise<Prepared | null>): Promise<Prepared | null> {
    const checked = await checkVersion(doc)
    let prepared: Prepared | null = null
    try {
        prepared = await reserve(checked)
        return prepared
    } finally {
        if (!prepared && "restored" in checked) await dropRestored(checked.restored)
    }
}

async function runPrepared({ guide, context, restored }: Prepared): Promise<void> {
    try {
        await runDeliveryGuide(guide, context)
    } finally {
        await dropRestored(restored)
    }
}

/**
 * Reserva a geração do guia da versão conferida, ou reaproveita o que ela já tem (pronto ou em geração). Devolve a
 * geração reservada (quem chama a executa) ou `null`. Só a manual encerra gerações de outras versões.
 */
async function reserveGuide(doc: IAgenticWorkbench, checked: CheckedVersion, manual: boolean): Promise<Prepared | null> {
    const { config, worktree, revision } = checked
    const workbenchId = String(doc._id)
    const ticket = doc.guideTicket ?? 0
    const { settings } = await loadAgenticSettings()
    const plugin = doc.kind === "plugin"
    const adopt = async (guide: IDeliveryGuide): Promise<boolean> => {
        const adopted = await setGuide(doc, String(guide._id))
        if (adopted && manual) await retireOthers(workbenchId, ticket, guide)
        return adopted
    }
    // Um pedido mais novo assumiu a mesa. O dono só não é avisado se o guia que ficou é o mesmo que ele pediu.
    const lost = async (guideId: string): Promise<null> => {
        if (!manual) return null
        const current = await AgenticWorkbench.findById(workbenchId).lean()
        if (String(current?.deliveryGuide?.id ?? "") === guideId) return null
        throw new DomainError(409, "Outro pedido mais recente assumiu o guia desta mesa, então este foi descartado", "DELIVERY_GUIDE_SUPERSEDED")
    }

    // Outra instância pode mexer no mesmo guia entre a leitura e a gravação: relê e decide de novo.
    for (let round = 0; round < 3; round += 1) {
        const existing = await DeliveryGuide.findOne({ workbenchId, fingerprint: revision.fingerprint }).lean()
        // Um pedido mais novo já decidiu sobre esta versão: este não reserva nem descarta nada por cima dele.
        if (existing && existing.ticket > ticket) return null
        if (existing && ((existing.state === "done" && !existing.omitted) || existing.state === "empty" || isRunning(existing))) {
            const kept = await DeliveryGuide.updateOne({ _id: existing._id, runId: existing.runId, state: existing.state }, { $max: { ticket } })
            if (kept.matchedCount === 0) continue
            return (await adopt(existing)) ? null : lost(String(existing._id))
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
        if (!(await adopt(guide))) {
            const guideId = String(guide._id)
            // Outra geração assumiu a mesa. A reserva só é descartada se ela não a adotou (o número é o desta).
            await DeliveryGuide.updateOne({ _id: guide._id, runId: reservation.runId, ticket }, { $set: { state: "superseded", finishedAt: new Date() } })
            // Se foi adotada, continua em geração: a outra aponta para ela e não a executa. Quem a reservou continua sendo quem executa.
            guide = await DeliveryGuide.findOneAndUpdate({ _id: guide._id, runId: reservation.runId, state: "generating" }, { $set: { heartbeatAt: new Date() } }, { returnDocument: "after" }).lean()
            if (!guide) return lost(guideId)
        }
        if (empty) return null
        const plan = doc.plans?.[(doc.approvedPlanVersion ?? doc.plans.length) - 1]?.text ?? null
        const directories = [...new Set([plugin ? worktree : config.sessionDirectory, worktree].filter((value): value is string => Boolean(value)))]
        return { guide, restored: checked.restored, context: { centralId: doc.centralId, directories, agent, instructions: config.instructions.guide, plan, title: doc.taskTitle, plugin } }
    }
    throw new DomainError(409, "Outra geração do guia estava em andamento", "DELIVERY_GUIDE_UNAVAILABLE")
}

/** A execução automática acabou antes de criar o guia: a aba mostra o motivo e só o dono tenta de novo. */
async function failAutoRun(doc: IAgenticWorkbench, error: string): Promise<void> {
    await AgenticWorkbench.updateOne({ _id: doc._id, guideAutoRun: { $ne: null }, "deliveryGuide.id": null }, { $set: { "guideAutoRun.error": error } }, { timestamps: false })
    await publish(doc)
}

/** Gasta a execução automática e reserva a geração; se ela já foi gasta, só confere a versão. */
async function prepareAutoRun(workbenchId: string): Promise<Prepared | null> {
    const { doc, claimed } = await openCheck(workbenchId, true)
    if (!doc) return null
    return withCheckedVersion(doc, async (checked) => {
        if (!claimed) return null
        try {
            if ("error" in checked) throw new Error(checked.error)
            return await reserveGuide(doc, checked, false)
        } catch (error) {
            await failAutoRun(doc, errorText(error))
            throw error
        }
    })
}

/** Início da entrega (prévia, PR ou plugin publicado): gera o guia na primeira vez da mesa. Nunca lança nem segura quem chamou. */
export async function ensureDeliveryGuide(workbenchId: string): Promise<void> {
    try {
        await deliveryGuideDb()
        const prepared = await withGuideLock(workbenchId, () => prepareAutoRun(workbenchId))
        if (prepared) await runPrepared(prepared)
    } catch (error) {
        log.error({ err: errorText(error), workbenchId }, "[guia] falha no gatilho do guia da entrega")
    }
}

/** Versão publicada (fim do build, PR, conflito, CI): só confere se o guia ainda é o dela. Nunca chama o agente nem lança. */
export async function checkDeliveryGuide(workbenchId: string): Promise<void> {
    try {
        await deliveryGuideDb()
        await withGuideLock(workbenchId, async () => {
            const { doc } = await openCheck(workbenchId, false)
            if (doc) await withCheckedVersion(doc, async () => null)
        })
    } catch (error) {
        log.error({ err: errorText(error), workbenchId }, "[guia] falha na conferência da versão do guia da entrega")
    }
}

type AutoRun = NonNullable<IAgenticWorkbench["guideAutoRun"]>

/** Estado da execução automática que ainda não criou o guia. Parada além do prazo da conferência: o processo dela caiu. */
function autoRunState(run: AutoRun): "failed" | "generating" | "interrupted" {
    if (run.error) return "failed"
    return Date.now() - new Date(run.at).getTime() < DELIVERY_GUIDE_CHECK_STALE_MS ? "generating" : "interrupted"
}

function toDto(doc: IAgenticWorkbench, guide: IDeliveryGuide | null): DeliveryGuideDto {
    const pointer = doc.deliveryGuide ?? null
    const stage = doc.stage as WorkbenchStage
    const ticket = doc.guideTicket ?? 0
    const pending = ticket !== (pointer?.ticket ?? 0)
    const checking = pending && Date.now() - new Date(doc.guideRequestedAt ?? 0).getTime() < DELIVERY_GUIDE_CHECK_STALE_MS
    const checkError = pending ? (checking ? null : "A conferência da versão foi interrompida") : (pointer?.error ?? null)
    const own = !guide ? (doc.guideAutoRun ? autoRunState(doc.guideAutoRun) : "none") : guide.state === "superseded" || (guide.state === "generating" && !isRunning(guide)) ? "interrupted" : guide.state
    // Sem itens para mostrar, a conferência que falhou é a falha.
    const state = checkError && (own === "none" || own === "empty") ? "failed" : own
    const previous = Boolean(guide && pointer && isPreviousGuide({ stage, turnStartedAt: doc.turnStartedAt, pointer, ticket, fingerprint: guide.fingerprint }))
    const known = isChecked(pointer, ticket)
    const complete = Boolean(known && guide && !isOutdatedGuide(pointer!, guide.fingerprint) && (own === "empty" || (own === "done" && !guide.omitted)))
    const canGenerate = !doc.deletionRequestedAt && state !== "generating" && !checking && !complete && DELIVERY_GUIDE_TAB_STAGES.includes(stage) && (!CLOSED_STAGES.includes(stage) || isRecoverable(doc, known))
    // Itens de outra versão: o erro da última tentativa dela não explica por que o guia é o anterior.
    const ownError = guide ? (state === "done" && previous ? null : guide.error) : (doc.guideAutoRun?.error ?? null)
    return {
        state,
        ticket,
        previous,
        onPreview: Boolean(guide && doc.previewFingerprint && doc.previewFingerprint === guide.fingerprint),
        checking,
        items: state === "done" ? (guide?.items ?? []) : [],
        omitted: state === "done" ? (guide?.omitted ?? 0) : 0,
        error: checkError ?? ownError,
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

/** Gerar / Gerar novamente / Tentar novamente (pedido do dono): reserva na hora e gera depois da resposta. */
export async function requestDeliveryGuide(workbenchId: string): Promise<DeliveryGuideDto> {
    const before = await getDeliveryGuide(workbenchId)
    if (!before.canGenerate) throw new DomainError(409, before.state === "generating" ? "O guia já está sendo gerado" : "O guia não pode ser gerado nesta etapa da mesa", "DELIVERY_GUIDE_UNAVAILABLE")
    const prepared = await withGuideLock(workbenchId, async () => {
        const { doc } = await openCheck(workbenchId, false)
        return doc ? withCheckedVersion(doc, async (checked) => ("error" in checked ? null : reserveGuide(doc, checked, true))) : null
    })
    if (prepared) {
        await recordAudit({ userId: getLocalUser().id, entidade: DELIVERY_GUIDE_AUDIT_ENTITY, entidadeId: String(prepared.guide._id), acao: AcaoAuditoria.ATUALIZAR, antes: { estado: before.state }, depois: { tarefa: prepared.guide.taskCode, estado: "generating" } })
        runAfterResponse("delivery-guide", () => runPrepared(prepared))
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
