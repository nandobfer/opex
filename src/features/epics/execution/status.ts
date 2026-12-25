import { TASK_AGENTIC_FLOW_LABELS } from "@/features/tasks/constants"
import type { GraphNodeDto } from "../graph/types"
import { EPIC_EXECUTION_MODE_LABELS, EPIC_FLOW_INHERIT_LABEL } from "./constants"
import { CENTRAL_PROBLEMS, INELIGIBLE_LABELS } from "./eligibility"
import type { EpicExecutionConfig } from "./schemas"
import type { EpicCentralSlotsDto, EpicExecutionDto } from "./types"

/** O que a barra de execução diz: ocupação do limite e por que o épico está aguardando (módulo PURO). */

const NAMED = 3
const list = (labels: readonly string[]) => (labels.length > NAMED ? `${labels.slice(0, NAMED).join(", ")} e mais ${labels.length - NAMED}` : new Intl.ListFormat("pt-BR").format(labels))
const count = (value: number, one: string, many: string) => (value === 1 ? `1 ${one}` : `${value} ${many}`)

/** "Automático · até 3 em paralelo · PR automático". */
export function configText({ mode, maxParallel, flow }: EpicExecutionConfig): string {
    const limit = maxParallel === null ? "limite da central" : `até ${maxParallel} em paralelo`
    return [EPIC_EXECUTION_MODE_LABELS[mode], limit, `fluxo: ${flow ? TASK_AGENTIC_FLOW_LABELS[flow] : EPIC_FLOW_INHERIT_LABEL}`].join(" · ")
}

/** "2 de 3 em execução"; sem limite próprio, só a contagem. */
export function occupancyText({ running, maxParallel }: Pick<EpicExecutionDto, "running" | "maxParallel">): string {
    return maxParallel === null ? `${running} em execução` : `${running} de ${maxParallel} em execução`
}

/** Tarefas aprovadas numa análise que ainda esperam a liberação do dono. */
export const retainedIds = ({ tasks }: Pick<EpicExecutionDto, "tasks">): string[] => tasks.filter((task) => task.ineligible === "awaiting_release").map((task) => task.taskId)

/** O que o dono pode escolher em "Iniciar disponíveis": as liberadas e as aprovadas numa análise que já caberiam (escolher é liberar). */
export function startableIds(execution: Pick<EpicExecutionDto, "eligible" | "tasks" | "centrals">, nodes: readonly GraphNodeDto[]): string[] {
    const byTask = new Map(nodes.flatMap((node) => (node.task ? [[node.task.id, node] as const] : [])))
    const ready = retainedIds(execution).filter((id) => {
        const node = byTask.get(id)
        return node && node.blockers.length === 0 && execution.centrals.some((central) => central.projectId === node.projectId)
    })
    return [...execution.eligible, ...ready]
}

export interface StartForecast {
    projectId: string
    /** Abrem agora. */
    now: number
    /** Esperam vaga (da central ou do limite do épico). */
    later: number
    /** `null` = repositório sem central pronta. */
    central: EpicCentralSlotsDto | null
}

/** Quantas mesas abrem agora em cada repositório, na ordem pedida. `room` = posições livres no limite do épico. */
export function startForecast(projectIds: readonly string[], centrals: readonly EpicCentralSlotsDto[], room = Number.POSITIVE_INFINITY): StartForecast[] {
    const rows = new Map<string, StartForecast>()
    let left = room
    for (const projectId of projectIds) {
        const row = rows.get(projectId) ?? { projectId, now: 0, later: 0, central: centrals.find((item) => item.projectId === projectId) ?? null }
        if (left > 0 && row.now < (row.central?.free ?? 0)) {
            row.now++
            left--
        } else row.later++
        rows.set(projectId, row)
    }
    return [...rows.values()]
}

export interface WaitingInput {
    execution: EpicExecutionDto
    nodes: readonly GraphNodeDto[]
    /** Entregas à espera do dono. */
    attention: number
}

/** Motivos pelos quais nada novo começa agora, do mais direto ao mais geral. Vazio = nada a explicar. */
export function waitingReasons({ execution, nodes, attention }: WaitingInput): string[] {
    const { mode, state, maxParallel, running, queued, eligible, tasks } = execution
    if (!execution.active) return ["O épico está encerrado. Retome o desenvolvimento para iniciar entregas."]
    const labels = new Map(nodes.flatMap((node) => (node.task ? [[node.task.id, node.label] as const] : [])))
    const named = (ids: readonly string[]) => list(ids.map((id) => labels.get(id) ?? "uma tarefa"))
    const having = (test: (task: EpicExecutionDto["tasks"][number]) => boolean) => tasks.filter(test).map((task) => task.taskId)

    const reasons: string[] = []
    if (state === "paused") reasons.push(`Nenhuma mesa nova abre sozinha até você retomar.${execution.reason ? ` Motivo: ${execution.reason}.` : ""} As mesas em andamento continuam.`)
    else if (state === "idle" && mode === "automatic") reasons.push(eligible.length ? "Nada abre sozinho até você clicar em Iniciar épico." : execution.reason ? `${execution.reason}.` : "Nenhuma entrega disponível agora.")
    else if (state === "idle") reasons.push(eligible.length ? `${count(eligible.length, "entrega pode", "entregas podem")} começar. Você escolhe quais iniciar.` : "Nenhuma entrega disponível agora.")

    if (state === "running") {
        const limited = having((task) => task.dispatch?.hold === "epic_limit")
        if (maxParallel !== null && running >= maxParallel && (eligible.length || limited.length)) reasons.push("O limite do épico foi atingido: a próxima abre quando uma mesa parar de executar.")
        const waitingSlot = having((task) => task.dispatch?.status === "queued" && task.dispatch.hold === null && task.ineligible === "queued")
        if (waitingSlot.length && queued > 0) reasons.push(`${named(waitingSlot)}: na fila, aguardando vaga na central.`)
        const retry = having((task) => task.dispatch?.hold === "retry")
        if (retry.length) reasons.push(`${named(retry)}: a mesa não abriu, nova tentativa em instantes.`)
        const withdrawn = having((task) => task.ineligible === "withdrawn")
        if (withdrawn.length) reasons.push(`${named(withdrawn)}: você retirou da fila. Devolva à automação para continuar.`)
    }

    const retained = having((task) => task.ineligible === "awaiting_release")
    if (retained.length) reasons.push(`${named(retained)}: ${retained.length === 1 ? "aprovada" : "aprovadas"} na análise, ${retained.length === 1 ? "aguarda" : "aguardam"} sua liberação. Iniciar ou retomar o épico não ${retained.length === 1 ? "a" : "as"} libera.`)
    const failed = having((task) => task.ineligible === "failed")
    if (failed.length) reasons.push(`${named(failed)}: não foi possível abrir a mesa.`)
    for (const problem of CENTRAL_PROBLEMS) {
        const affected = having((task) => task.ineligible === problem)
        if (affected.length) reasons.push(`${named(affected)}: ${INELIGIBLE_LABELS[problem].toLowerCase()}.`)
    }
    if (attention) reasons.push(count(attention, "item espera por você.", "itens esperam por você."))
    if (!eligible.length && !queued) {
        const blocked = new Set(having((task) => task.ineligible === "blocked"))
        const blockers = [...new Set(nodes.filter((node) => node.task && blocked.has(node.task.id)).flatMap((node) => node.blockers.map((item) => item.label)))]
        if (blockers.length) reasons.push(`As próximas dependem do merge de ${list(blockers)}.`)
    }
    return reasons
}
