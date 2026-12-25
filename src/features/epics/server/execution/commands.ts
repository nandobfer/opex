import { randomUUID } from "node:crypto"
import { DomainError } from "@/lib/api/route"
import { AcaoAuditoria, recordAudit } from "@/lib/db"
import { Epic, type IEpicExecution } from "@/lib/db/models/Epic"
import { EpicDispatch } from "@/lib/db/models/EpicExecution"
import { PrognosticProposal } from "@/lib/db/models/Prognostic"
import { TASK_AGENTIC_FLOW_LABELS } from "@/features/tasks/constants"
import { EPIC_AUDIT_ENTITY } from "../../constants"
import { EPIC_EXECUTION_ERROR, EPIC_EXECUTION_MODE_LABELS, EPIC_FLOW_INHERIT_LABEL, type EpicCommandSource, type EpicExecutionChange } from "../../execution/constants"
import { executionOf, INELIGIBLE_LABELS } from "../../execution/eligibility"
import type { EpicTaskExecutionAction, UpdateEpicExecutionInput } from "../../execution/schemas"
import type { EpicExecutionDto } from "../../execution/types"
import { loadActiveEpic, type EpicRoot } from "../children"
import { publishEpicUpdated, wakeQueues } from "../events"
import { withLinksLock } from "../lock"
import { publishExecution } from "./dispatches"
import { createDispatch, reconcileEpicsLater } from "./reconcile"
import { loadExecutionSnapshot } from "./snapshot"
import { recordExecutionMetric } from "./telemetry"
import { getEpicExecution } from "./view"

/** Decisões do dono sobre a execução. Todas gravam sob a trava dos vínculos, a mesma que cria a mesa. */

const audit = (root: EpicRoot["root"], actorId: string, origem: EpicCommandSource, antes: Record<string, unknown>, depois: Record<string, unknown>) =>
    recordAudit({ userId: actorId, entidade: EPIC_AUDIT_ENTITY, entidadeId: String(root._id), acao: AcaoAuditoria.ATUALIZAR, antes: { codigo: root.code, ...antes }, depois: { codigo: root.code, ...depois, origem } })

const saveExecution = (epicId: string, execution: IEpicExecution) => Epic.updateOne({ taskId: epicId }, { $set: { execution } })

const describe = (execution: Pick<IEpicExecution, "mode" | "maxParallel" | "flow">) => ({
    modoDeExecucao: EPIC_EXECUTION_MODE_LABELS[execution.mode],
    limiteEmParalelo: execution.maxParallel ?? "limite da central",
    fluxoDasTarefas: execution.flow ? TASK_AGENTIC_FLOW_LABELS[execution.flow] : EPIC_FLOW_INHERIT_LABEL,
})

async function announce(epicId: string, kind: EpicExecutionChange, execution: IEpicExecution, durationMs?: number): Promise<void> {
    recordExecutionMetric({ mode: execution.mode, event: kind, durationMs })
    await publishExecution(epicId, kind)
    await publishEpicUpdated(epicId, "updated")
}

/** A tarefa aprovada numa análise passa a valer como qualquer outra entrega. */
const releaseTasks = (taskIds: readonly string[]) => PrognosticProposal.updateMany({ createdTaskId: { $in: taskIds }, releasedAt: null }, { $set: { releasedAt: new Date() } })

/** Troca o estado sob a trava; `next` recusa a transição inválida. */
async function transition(epicId: string, next: (current: IEpicExecution, loaded: EpicRoot) => IEpicExecution | Promise<IEpicExecution>): Promise<EpicRoot & { before: IEpicExecution; after: IEpicExecution }> {
    return withLinksLock(async () => {
        const loaded = await loadActiveEpic(epicId)
        const before = executionOf(loaded.epic)
        const after = await next(before, loaded)
        await saveExecution(epicId, after)
        return { ...loaded, before, after }
    })
}

/** Modo, limite e fluxo. Nunca inicia nada; sair do Automático com a execução em curso a pausa. */
export async function configureEpicExecution(epicId: string, input: UpdateEpicExecutionInput, actorId: string, source: EpicCommandSource = "tela"): Promise<EpicExecutionDto> {
    const { root, before, after } = await transition(epicId, (current) => {
        const next = { ...current, ...Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined)) } as IEpicExecution
        // Outro modo recomeça a contagem do que já estava disponível.
        if (next.mode !== current.mode) Object.assign(next, { suggestedTaskIds: null, releaseNotice: null })
        if (current.state === "running" && next.mode !== "automatic") return { ...next, state: "paused", by: actorId, at: new Date(), reason: `Modo alterado para ${EPIC_EXECUTION_MODE_LABELS[next.mode]}` }
        return next
    })
    await audit(root, actorId, source, describe(before), { ...describe(after), ...(before.state !== after.state ? { execucao: "pausada" } : {}) })
    await announce(epicId, before.state === after.state ? "config" : "paused", after)
    reconcileEpicsLater([epicId])
    return getEpicExecution(epicId)
}

/** "Iniciar épico": o único gesto que liga a execução automática. */
export async function startEpicExecution(epicId: string, actorId: string, source: EpicCommandSource = "tela"): Promise<EpicExecutionDto> {
    const { root, after } = await transition(epicId, async (current) => {
        if (current.mode !== "automatic") throw new DomainError(409, "O épico não está no modo Automático: troque o modo antes de iniciar", EPIC_EXECUTION_ERROR.notAutomatic)
        if (current.state !== "idle") throw new DomainError(409, current.state === "paused" ? "A execução está pausada: use Retomar" : "O épico já está em execução", EPIC_EXECUTION_ERROR.alreadyRunning)
        const { items } = await loadExecutionSnapshot(epicId)
        if (!items.some((item) => item.node.counted && !(item.node.concluded && item.node.delivered))) throw new DomainError(409, "O épico não tem entregas pendentes para executar", EPIC_EXECUTION_ERROR.nothingToDo)
        return { ...current, state: "running", runId: randomUUID(), by: actorId, at: new Date(), reason: null }
    })
    await audit(root, actorId, source, { execucao: "não iniciada" }, { execucao: "iniciada", ...describe(after) })
    await announce(epicId, "started", after)
    reconcileEpicsLater([epicId])
    return getEpicExecution(epicId)
}

/** Depois desta resposta nenhuma mesa automática nova abre: a abertura confere o estado na mesma trava. */
export async function pauseEpicExecution(epicId: string, reason: string | null, actorId: string, source: EpicCommandSource = "tela"): Promise<EpicExecutionDto> {
    const { root, after } = await transition(epicId, (current) => {
        if (current.state !== "running") throw new DomainError(409, "O épico não está em execução", EPIC_EXECUTION_ERROR.notRunning)
        return { ...current, state: "paused", by: actorId, at: new Date(), reason: reason || null }
    })
    await audit(root, actorId, source, { execucao: "em execução" }, { execucao: "pausada", ...(reason ? { motivo: reason } : {}) })
    await announce(epicId, "paused", after)
    return getEpicExecution(epicId)
}

export async function resumeEpicExecution(epicId: string, actorId: string, source: EpicCommandSource = "tela"): Promise<EpicExecutionDto> {
    const { root, before, after } = await transition(epicId, (current) => {
        if (current.state !== "paused") throw new DomainError(409, "A execução não está pausada", EPIC_EXECUTION_ERROR.notRunning)
        if (current.mode !== "automatic") throw new DomainError(409, "O épico não está no modo Automático: troque o modo antes de retomar", EPIC_EXECUTION_ERROR.notAutomatic)
        return { ...current, state: "running", runId: current.runId ?? randomUUID(), by: actorId, at: new Date(), reason: null }
    })
    await audit(root, actorId, source, { execucao: "pausada" }, { execucao: "retomada" })
    await announce(epicId, "resumed", after, before.at ? Date.now() - new Date(before.at).getTime() : 0)
    const queued = await EpicDispatch.find({ epicId, status: "queued" }).select({ taskId: 1 }).lean()
    // Os cards que ficaram na fila voltam a disputar vaga já.
    wakeQueues(queued.map((dispatch) => dispatch.taskId))
    reconcileEpicsLater([epicId])
    return getEpicExecution(epicId)
}

/** "Iniciar disponíveis": encaminha as entregas escolhidas. Respeita as vagas da central, não a pausa nem o limite do épico. */
export async function startEpicTasks(epicId: string, taskIds: readonly string[], actorId: string, source: EpicCommandSource = "tela"): Promise<EpicExecutionDto> {
    const ids = [...new Set(taskIds)]
    const { root, codes, released, execution } = await withLinksLock(async () => {
        await loadActiveEpic(epicId)
        const snapshot = await loadExecutionSnapshot(epicId)
        const byId = new Map(snapshot.items.map((item) => [item.id, item]))
        const missing = ids.filter((id) => !byId.has(id))
        if (missing.length) throw new DomainError(400, "Uma das tarefas não é mais deste épico", EPIC_EXECUTION_ERROR.notEligible, { taskIds: missing })
        const chosen = ids.map((id) => byId.get(id)!)
        // O card que a automação já pôs na fila passa a ser uma escolha do dono.
        const held = chosen.filter((item) => item.ineligible === "queued" && item.dispatch?.status === "queued")
        const fresh = chosen.filter((item) => !held.includes(item))
        const refused = fresh.filter((item) => item.ineligible !== null && !((item.ineligible === "withdrawn" || item.ineligible === "failed" || item.ineligible === "awaiting_release") && !item.central.problem && !item.blocked))
        if (refused.length) throw new DomainError(409, refused.map((item) => `${item.task.code}: ${INELIGIBLE_LABELS[item.ineligible!].toLowerCase()}`).join("; "), EPIC_EXECUTION_ERROR.notEligible, { taskIds: refused.map((item) => item.id) })
        for (const item of held) await EpicDispatch.updateOne({ _id: item.dispatch!._id, status: "queued" }, { $set: { origin: "selection", runId: null, actorId, attempts: 0, nextAttemptAt: null } })
        // Escolher a entrega já é liberá-la.
        const retained = fresh.filter((item) => item.ineligible === "awaiting_release").map((item) => item.id)
        if (retained.length) await releaseTasks(retained)
        for (const item of fresh) await createDispatch(snapshot, item, "selection", actorId)
        return { root: snapshot.root, codes: chosen.map((item) => item.task.code), released: held.map((item) => item.id), execution: snapshot.execution }
    })
    await audit(root as EpicRoot["root"], actorId, source, {}, { iniciadas: codes.join(", ") })
    await announce(epicId, "dispatched", execution)
    wakeQueues(released)
    reconcileEpicsLater([epicId])
    return getEpicExecution(epicId)
}

export async function changeTaskExecution(epicId: string, taskId: string, action: EpicTaskExecutionAction, actorId: string, source: EpicCommandSource = "tela"): Promise<EpicExecutionDto> {
    const { root, code, execution } = await withLinksLock(async () => {
        await loadActiveEpic(epicId)
        const snapshot = await loadExecutionSnapshot(epicId)
        const item = snapshot.items.find((child) => child.id === taskId)
        if (!item) throw new DomainError(404, "A tarefa não é deste épico", EPIC_EXECUTION_ERROR.notEligible)
        if (action === "release") {
            if (item.ineligible !== "awaiting_release") throw new DomainError(409, `${item.task.code} não está aguardando liberação`, EPIC_EXECUTION_ERROR.notEligible)
            await releaseTasks([taskId])
            return { root: snapshot.root, code: item.task.code, execution: snapshot.execution }
        }
        const expected = action === "return" ? "withdrawn" : "failed"
        if (!item.dispatch || item.ineligible !== expected) throw new DomainError(409, action === "return" ? `${item.task.code} não foi retirada da automação` : `${item.task.code} não tem abertura de mesa com falha`, EPIC_EXECUTION_ERROR.notEligible)
        await EpicDispatch.updateOne({ _id: item.dispatch._id }, { $set: action === "return" ? { status: "cancelled" } : { status: "queued", attempts: 0, nextAttemptAt: null, reason: null, endedAt: null } })
        return { root: snapshot.root, code: item.task.code, execution: snapshot.execution }
    })
    await audit(root as EpicRoot["root"], actorId, source, {}, action === "release" ? { liberadaParaOAutomatico: code } : action === "return" ? { devolvidaAAutomacao: code } : { novaTentativaDeAbrir: code })
    await announce(epicId, action === "release" ? "config" : "dispatched", execution)
    if (action === "retry") wakeQueues([taskId])
    reconcileEpicsLater([epicId])
    return getEpicExecution(epicId)
}
