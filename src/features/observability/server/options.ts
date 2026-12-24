import { TELEMETRY_PROJECTS } from "@/features/telemetry/constants"
import { DomainError } from "@/lib/api/route"
import { dbConnect } from "@/lib/db"
import { DevTask } from "@/lib/db/models/DevTask"
import { OperationLink, type IOperationLink } from "@/lib/db/models/Observability"
import { OBSERVABILITY_ENVIRONMENTS, type ObservabilityEnvironment } from "../constants"
import { featureLabel } from "../project-metrics"
import type { ObservabilityOptionsDto } from "../types"
import { describeOperation } from "./history"
import { ReleaseHistory, taskRefs, type TaskRef } from "./releases"
import { knownOperations } from "./selection"

const byLabel = <T extends { label: string }>(items: T[]) => items.sort((a, b) => a.label.localeCompare(b.label, "pt-BR", { numeric: true }))

/** Opções dos filtros. Rota própria: pedir a lista de tarefas ao app contaria como uso do quadro. */
export async function getObservabilityOptions(project: string, environment: ObservabilityEnvironment): Promise<ObservabilityOptionsDto> {
    await dbConnect()
    if (!TELEMETRY_PROJECTS.some(({ id }) => id === project)) throw new DomainError(404, "Projeto sem métricas mapeadas no Opex", "UNKNOWN_PROJECT")
    const [history, names, links] = await Promise.all([ReleaseHistory.load(project, environment), knownOperations(project, environment), OperationLink.find({ project, state: "confirmed" }).lean<IOperationLink[]>()])
    const linked = await taskRefs(links.map(({ taskId }) => taskId))
    const tasks = new Map<string, TaskRef>([...history.deliveredTasks, ...linked.values()].map((task) => [task.id, task]))
    const epicIds = [...new Set([...tasks.values()].flatMap(({ epicId }) => epicId ?? []))]
    const epics = epicIds.length ? await DevTask.find({ _id: { $in: epicIds } }).select({ code: 1, title: 1 }).lean() : []
    const operations = names.map((value) => ({ value, ...describeOperation(project, value) }))
    return {
        environments: project === "opex" ? [...OBSERVABILITY_ENVIRONMENTS] : ["production"],
        releases: history.list,
        features: byLabel([...new Set(operations.map(({ feature }) => feature))].map((value) => ({ value, label: featureLabel(value) }))),
        operations: byLabel(operations.map(({ value, label, feature }) => ({ value, label, feature }))),
        tasks: [...tasks.values()].sort((a, b) => b.code.localeCompare(a.code, "pt-BR", { numeric: true })).map(({ id, code, title, epicId }) => ({ value: id, label: `${code} ${title}`, epicId })),
        epics: byLabel(epics.map((epic) => ({ value: String(epic._id), label: `${epic.code} ${epic.title}` }))),
    }
}
