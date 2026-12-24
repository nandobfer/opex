import { dbConnect } from "@/lib/db"
import { DevTask } from "@/lib/db/models/DevTask"
import { OperationLink, type IOperationLink } from "@/lib/db/models/Observability"
import { OBSERVABILITY_ENVIRONMENTS, OPEX_PROJECT, type ObservabilityEnvironment } from "../constants"
import type { ObservabilityOptionsDto } from "../types"
import { requireObservedProject } from "./registry"
import { ReleaseHistory, taskRefs, type TaskRef } from "./releases"
import { knownOperations } from "./selection"

const byLabel = <T extends { label: string }>(items: T[]) => items.sort((a, b) => a.label.localeCompare(b.label, "pt-BR", { numeric: true }))

/** Opções dos filtros. Rota própria: pedir a lista de tarefas ao app contaria como uso do quadro. */
export async function getObservabilityOptions(project: string, environment: ObservabilityEnvironment): Promise<ObservabilityOptionsDto> {
    await dbConnect()
    const observed = await requireObservedProject(project)
    const [history, names, links] = await Promise.all([ReleaseHistory.load(observed, environment), knownOperations(observed, environment), OperationLink.find({ project, state: "confirmed" }).lean<IOperationLink[]>()])
    const [delivered, linked] = await Promise.all([history.deliveredTasks(observed), taskRefs(links.map(({ taskId }) => taskId))])
    const tasks = new Map<string, TaskRef>([...delivered, ...linked.values()].map((task) => [task.id, task]))
    const epicIds = [...new Set([...tasks.values()].flatMap(({ epicId }) => epicId ?? []))]
    const epics = epicIds.length ? await DevTask.find({ _id: { $in: epicIds } }).select({ code: 1, title: 1 }).lean() : []
    const operations = names.map((value) => ({ value, ...observed.describe(value) }))
    return {
        environments: project === OPEX_PROJECT ? [...OBSERVABILITY_ENVIRONMENTS] : ["production"],
        releases: history.list,
        features: byLabel([...new Set(operations.map(({ feature }) => feature))].map((value) => ({ value, label: observed.featureLabel(value) }))),
        operations: byLabel(operations.map(({ value, label, feature }) => ({ value, label, feature }))),
        tasks: [...tasks.values()].sort((a, b) => b.code.localeCompare(a.code, "pt-BR", { numeric: true })).map(({ id, code, title, epicId }) => ({ value: id, label: `${code} ${title}`, epicId })),
        epics: byLabel(epics.map((epic) => ({ value: String(epic._id), label: `${epic.code} ${epic.title}` }))),
    }
}
