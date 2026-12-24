import { TELEMETRY_CATALOG } from "@/features/telemetry/catalog"
import { DevTask } from "@/lib/db/models/DevTask"
import { ObservabilityOperation, OperationLink, type IObservabilityOperation, type IOperationLink } from "@/lib/db/models/Observability"
import { PANEL_FEATURE, type ObservabilityEnvironment } from "../constants"
import type { ObservabilityReadInput } from "../schemas"
import { PROJECT_METRICS, operationIdentity } from "../project-metrics"
import type { GapDto } from "../types"
import { describeOperation, type TimedRow } from "./history"
import { taskRefs, type ReleaseHistory } from "./releases"

type SelectionFilters = Pick<ObservabilityReadInput, "releases" | "features" | "operations" | "tasks" | "epics">

/**
 * Filtros resolvidos num conjunto de operações e versões. Várias entregas podem dividir uma operação: a soma é sobre o
 * conjunto, então ela conta uma vez só.
 */
export interface Selection {
    matches(item: TimedRow): boolean
    /** Condição equivalente no MongoDB, para as ocorrências. */
    mongo(known: readonly string[]): Record<string, unknown>
    active: boolean
    gaps: GapDto[]
}

const filled = <T>(list: readonly T[] | undefined): readonly T[] | null => (list?.length ? list : null)

/** Tarefas escolhidas e as dos épicos escolhidos; com os dois filtros, só as tarefas que pertencem aos épicos. */
export async function selectedTasks({ tasks, epics }: Pick<SelectionFilters, "tasks" | "epics">): Promise<Set<string> | null> {
    const own = filled(tasks)
    if (!filled(epics)) return own ? new Set(own) : null
    const children = new Set((await DevTask.find({ epicId: { $in: epics } }).select({ _id: 1 }).lean()).map(({ _id }) => String(_id)))
    return own ? new Set(own.filter((id) => children.has(id))) : children
}

export async function resolveSelection(project: string, filters: SelectionFilters, history: ReleaseHistory, { ignoreReleases = false } = {}): Promise<Selection> {
    const gaps: GapDto[] = []
    const releases = ignoreReleases ? null : filled(filters.releases)
    const features = filled(filters.features)
    const operations = filled(filters.operations)
    const tasks = await selectedTasks(filters)
    /** Operações confirmadas de cada entrega e as versões em que ela esteve no ar (`null` = qualquer uma). */
    let deliveries: { operations: string[]; releases: string[] | null }[] | null = null
    if (tasks) {
        const links = tasks.size > 0 ? await OperationLink.find({ project, taskId: { $in: [...tasks] }, state: "confirmed" }).lean<IOperationLink[]>() : []
        const linked = new Set(links.map(({ taskId }) => taskId))
        const names = await taskRefs([...tasks])
        const code = (id: string) => names.get(id)?.code ?? "tarefa removida"
        const missing = [...tasks].filter((id) => !linked.has(id))
        if (missing.length > 0) gaps.push({ kind: "association", message: `Sem operação confirmada em ${missing.slice(0, 5).map(code).join(", ")}${missing.length > 5 ? ` e mais ${missing.length - 5}` : ""}. Confirme as operações na aba Associações.` })
        if (tasks.size === 0) gaps.push({ kind: "association", message: "Nenhuma tarefa corresponde aos filtros de tarefa e épico." })
        deliveries = [...linked].map((taskId) => {
            const live = history.releasesOf(taskId)
            if (!ignoreReleases && live.state !== "ok") gaps.push({ kind: "delivery", message: `As versões com ${code(taskId)} não foram todas conferidas: os totais podem estar incompletos.` })
            return { operations: links.filter((link) => link.taskId === taskId).map(({ operation }) => operation), releases: ignoreReleases ? null : live.ids }
        })
    }
    const inDelivery = (operation: string, releaseId: string | null) => deliveries === null || deliveries.some((item) => item.operations.includes(operation) && (item.releases === null || (releaseId !== null && item.releases.includes(releaseId))))
    return {
        active: Boolean(releases || features || operations || tasks),
        gaps,
        matches: ({ releaseId, row }) =>
            (!releases || (releaseId !== null && releases.includes(releaseId))) && (!features || features.includes(row.feature)) && (!operations || operations.includes(row.operation)) && inDelivery(row.operation, releaseId),
        mongo(known) {
            const conditions: Record<string, unknown>[] = []
            if (releases) conditions.push({ releaseId: { $in: releases } })
            if (operations) conditions.push({ operation: { $in: operations } })
            if (features) conditions.push({ operation: { $in: known.filter((name) => features.includes(describeOperation(project, name).feature)) } })
            if (deliveries) conditions.push(deliveries.length ? { $or: deliveries.map((item) => ({ operation: { $in: item.operations }, ...(item.releases ? { releaseId: { $in: item.releases } } : {}) })) } : { operation: { $in: [] } })
            return conditions.length ? { $and: conditions } : {}
        },
    }
}

/** Operações já medidas no ambiente, sem as do próprio painel. */
export async function measuredOperations(project: string, environment: ObservabilityEnvironment): Promise<IObservabilityOperation[]> {
    const found = await ObservabilityOperation.find({ project, environment }).lean<IObservabilityOperation[]>()
    return found.filter(({ operation }) => describeOperation(project, operation).feature !== PANEL_FEATURE)
}

/** Todas as operações conhecidas: as do catálogo, as do mapa e as já medidas. */
export async function knownOperations(project: string, environment: ObservabilityEnvironment): Promise<string[]> {
    const mapped = (PROJECT_METRICS[project] ?? []).flatMap((group) => Object.keys(group.operations ?? {}).map((value) => operationIdentity(group, value).name))
    const catalog = project === "opex" ? TELEMETRY_CATALOG.operations.filter(({ feature }) => feature !== PANEL_FEATURE).map(({ name }) => name) : []
    return [...new Set([...catalog, ...mapped, ...(await measuredOperations(project, environment)).map(({ operation }) => operation)])]
}
