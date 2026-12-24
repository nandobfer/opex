import { Types, type QueryFilter } from "mongoose"
import { DevTask } from "@/lib/db/models/DevTask"
import { OperationLink, type IOperationLink } from "@/lib/db/models/Observability"
import type { ObservabilityEnvironment } from "../constants"
import type { ObservabilityReadInput } from "../schemas"
import type { AssociationDto } from "../types"
import { readHypotheses, type Page } from "./hypotheses"
import type { ObservedProject } from "./registry"
import { taskRefs, type ReleaseHistory } from "./releases"
import { measuredOperations, selectedTasks } from "./selection"

/** Decisões devolvidas por vínculo. O histórico completo fica no banco. */
const HISTORY_LIMIT = 10
const REASONS = { manual: "Confirmada por você.", hypothesis: "Sugerida pelo sistema e decidida por você." } as const

function describe(project: ObservedProject, operation: string): Pick<AssociationDto, "label" | "feature"> {
    const { label, feature } = project.describe(operation)
    return { label, feature }
}

const toDto = (project: ObservedProject, history: ReleaseHistory, link: Pick<IOperationLink, "operation" | "taskId">, task: AssociationDto["task"], extra: Pick<AssociationDto, "state" | "reason" | "since" | "history">): AssociationDto => ({
    operation: link.operation,
    ...describe(project, link.operation),
    task,
    releases: history.releasesOf(link.taskId).ids.map((id) => ({ id, label: history.label(id) ?? id })),
    ...extra,
})

const historyDto = (link: IOperationLink): AssociationDto["history"] => link.history.map(({ at, action, by }) => ({ at: at.toISOString(), action, by }))

function linkDto(project: ObservedProject, history: ReleaseHistory, link: IOperationLink, task: AssociationDto["task"]): AssociationDto {
    return toDto(project, history, link, task, {
        state: link.state ?? "hypothesis",
        reason: REASONS[link.origin],
        since: link.validFrom?.toISOString() ?? null,
        history: historyDto(link),
    })
}

type AssociationFilters = Pick<ObservabilityReadInput, "operations" | "features" | "releases" | "tasks" | "epics">

const DECIDED: Pick<QueryFilter<IOperationLink>, "state"> = { state: { $in: ["confirmed", "rejected"] } }
/** O histórico já sai do banco cortado. */
const RECENT = { history: { $slice: -HISTORY_LIMIT } }

const has = (list: readonly string[] | undefined, value: string) => !list?.length || list.includes(value)

/** Só os ids das tarefas que ainda existem: um vínculo de tarefa removida não conta no total nem ocupa lugar na página. */
async function existingTasks(ids: readonly string[]): Promise<string[]> {
    const valid = ids.filter((id) => Types.ObjectId.isValid(id))
    if (valid.length === 0) return []
    return (await DevTask.find({ _id: { $in: valid } }).select({ _id: 1 }).lean()).map(({ _id }) => String(_id))
}

/**
 * Vínculos decididos pelo dono e as hipóteses calculadas agora, na ordem hipóteses, confirmados e recusados. Um par já decidido
 * não volta como hipótese. Os filtros e a página valem antes da montagem: histórico e dados das tarefas só são lidos para o que
 * vai na resposta. Sem `page`, devolve todos (a aba de uma tarefa, já filtrada por ela).
 */
export async function listAssociations(project: ObservedProject, environment: ObservabilityEnvironment, history: ReleaseHistory, filters: AssociationFilters, page?: Page): Promise<{ items: AssociationDto[]; total: number; operations: number; linked: number }> {
    const chosen = await selectedTasks(filters)
    const scope = { project: project.id, ...DECIDED, ...(chosen ? { taskId: { $in: [...chosen] } } : {}) }
    const [measured, confirmed, operations, linkedTasks] = await Promise.all([
        measuredOperations(project, environment),
        OperationLink.distinct("operation", { project: project.id, state: "confirmed" }),
        OperationLink.distinct("operation", scope),
        OperationLink.distinct("taskId", scope),
    ])
    const wantedOperation = (operation: string) => has(filters.operations, operation) && has(filters.features, project.describe(operation).feature)
    const wantedTask = (taskId: string) => (!chosen || chosen.has(taskId)) && (!filters.releases?.length || history.releasesOf(taskId).ids.some((id) => has(filters.releases, id)))
    const [{ items: guesses, total: guessed }, tasks] = await Promise.all([
        readHypotheses({ project: project.id, environment, operations: measured.map(({ operation }) => operation).filter(wantedOperation), brought: history.brought(), wantedTask }, page),
        existingTasks(linkedTasks.filter(wantedTask)),
    ])

    const decided = { project: project.id, ...DECIDED, operation: { $in: operations.filter(wantedOperation) }, taskId: { $in: tasks } }
    const left = page ? page.limit - guesses.length : null
    const sorted = () => OperationLink.find(decided).select(RECENT).sort({ state: 1, operation: 1, taskId: 1 })
    const [count, links, undone] = await Promise.all([
        OperationLink.countDocuments(decided),
        left === 0 ? [] : left === null || !page ? sorted().lean<IOperationLink[]>() : sorted().skip(Math.max(0, page.skip - guessed)).limit(left).lean<IOperationLink[]>(),
        // Uma decisão desfeita volta como hipótese, com o histórico.
        guesses.length > 0 ? OperationLink.find({ _id: { $in: guesses.map(({ operation, taskId }) => `${project.id}|${operation}|${taskId}`) } }).select(RECENT).lean<IOperationLink[]>() : [],
    ])
    const refs = await taskRefs([...guesses, ...links].map(({ taskId }) => taskId))
    const items = [
        ...guesses.flatMap((item) => {
            const task = refs.get(item.taskId)
            const others = item.candidates > 1 ? ` Outras ${item.candidates - 1} entregas vieram na mesma versão.` : ""
            const previous = undone.find((link) => link.operation === item.operation && link.taskId === item.taskId)
            return task ? [toDto(project, history, item, task, { state: "hypothesis", reason: `Foi medida pela primeira vez na versão ${history.label(item.releaseId)}, que trouxe esta entrega.${others}`, since: null, history: previous ? historyDto(previous) : [] })] : []
        }),
        ...links.flatMap((link) => {
            const task = refs.get(link.taskId)
            return task ? [linkDto(project, history, link, task)] : []
        }),
    ]
    const linked = new Set(confirmed)
    return { items, total: guessed + count, operations: measured.length, linked: measured.filter(({ operation }) => linked.has(operation)).length }
}
