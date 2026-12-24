import { OperationLink, type IObservabilityOperation, type IOperationLink } from "@/lib/db/models/Observability"
import type { ObservabilityEnvironment } from "../constants"
import { hypothesesOf, linkKey } from "../logic/hypotheses"
import type { ObservabilityReadInput } from "../schemas"
import type { AssociationDto } from "../types"
import { describeOperation } from "./history"
import { taskRefs, type ReleaseHistory } from "./releases"
import { measuredOperations, selectedTasks } from "./selection"

/** Decisões devolvidas por vínculo. O histórico completo fica no banco. */
const HISTORY_LIMIT = 10
const REASONS = { manual: "Confirmada por você.", hypothesis: "Sugerida pelo sistema e decidida por você." } as const

const toDto = (project: string, history: ReleaseHistory, link: Pick<IOperationLink, "operation" | "taskId">, task: AssociationDto["task"], extra: Pick<AssociationDto, "state" | "reason" | "since" | "history">): AssociationDto => ({
    operation: link.operation,
    ...describeOperation(project, link.operation),
    task,
    releases: history.releasesOf(link.taskId).ids.map((id) => ({ id, label: history.label(id) ?? id })),
    ...extra,
})

export function linkDto(project: string, history: ReleaseHistory, link: IOperationLink, task: AssociationDto["task"]): AssociationDto {
    return toDto(project, history, link, task, {
        state: link.state ?? "hypothesis",
        reason: REASONS[link.origin],
        since: link.validFrom?.toISOString() ?? null,
        history: link.history.slice(-HISTORY_LIMIT).map(({ at, action, by }) => ({ at: at.toISOString(), action, by })),
    })
}

/** Vínculos decididos pelo dono e as hipóteses calculadas agora. Um par já decidido não volta como hipótese. */
export async function listAssociations(project: string, environment: ObservabilityEnvironment, history: ReleaseHistory): Promise<{ items: AssociationDto[]; measured: IObservabilityOperation[]; linked: number }> {
    const [links, measured] = await Promise.all([OperationLink.find({ project }).lean<IOperationLink[]>(), measuredOperations(project, environment)])
    const decided = links.filter(({ state }) => state !== null)
    const hypotheses = hypothesesOf(
        measured.map(({ operation, firstReleaseId }) => ({ operation, releaseId: firstReleaseId })),
        history.brought(),
        new Set(decided.map(({ operation, taskId }) => linkKey(operation, taskId))),
    )
    const tasks = await taskRefs([...decided, ...hypotheses].map(({ taskId }) => taskId))
    const items = [
        ...decided.flatMap((link) => {
            const task = tasks.get(link.taskId)
            return task ? [linkDto(project, history, link, task)] : []
        }),
        ...hypotheses.flatMap((item) => {
            const task = tasks.get(item.taskId)
            const others = item.candidates > 1 ? ` Outras ${item.candidates - 1} entregas vieram na mesma versão.` : ""
            const previous = links.find((link) => link.operation === item.operation && link.taskId === item.taskId)
            return task ? [toDto(project, history, item, task, { state: "hypothesis", reason: `Foi medida pela primeira vez na versão ${history.label(item.releaseId)}, que trouxe esta entrega.${others}`, since: null, history: previous ? linkDto(project, history, previous, task).history : [] })] : []
        }),
    ]
    const confirmed = new Set(decided.filter(({ state }) => state === "confirmed").map(({ operation }) => operation))
    return { items, measured, linked: measured.filter(({ operation }) => confirmed.has(operation)).length }
}

const rank = { hypothesis: 0, confirmed: 1, rejected: 2 } as const

export async function filterAssociations(items: readonly AssociationDto[], filters: ObservabilityReadInput): Promise<AssociationDto[]> {
    const tasks = await selectedTasks(filters)
    const has = (list: readonly string[] | undefined, value: string) => !list?.length || list.includes(value)
    return items
        .filter((item) => has(filters.operations, item.operation) && has(filters.features, item.feature) && (!tasks || tasks.has(item.task.id)) && (!filters.releases?.length || item.releases.some(({ id }) => filters.releases?.includes(id))))
        .sort((a, b) => rank[a.state] - rank[b.state] || a.label.localeCompare(b.label, "pt-BR") || a.task.code.localeCompare(b.task.code, "pt-BR", { numeric: true }))
}
