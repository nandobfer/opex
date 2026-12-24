import { DomainError } from "@/lib/api/route"
import { dbConnect } from "@/lib/db"
import { DevTask } from "@/lib/db/models/DevTask"
import { OperationLink } from "@/lib/db/models/Observability"
import { Types } from "mongoose"
import type { TaskObservabilityDto } from "../types"
import { listAssociations } from "./associations"
import { listObservedProjects } from "./registry"
import { projectsWithDelivery, ReleaseHistory } from "./releases"

/** Onde a entrega de uma tarefa está no ar e as operações ligadas a ela. */
export async function getTaskObservability(taskId: string): Promise<TaskObservabilityDto> {
    await dbConnect()
    if (!Types.ObjectId.isValid(taskId) || !(await DevTask.exists({ _id: taskId }))) throw new DomainError(404, "Tarefa não encontrada", "TASK_NOT_FOUND")
    const observed = await listObservedProjects({ archived: true })
    const [linked, delivered] = await Promise.all([OperationLink.distinct("project", { taskId, state: { $ne: null } }), projectsWithDelivery(observed, taskId)])
    const projects = observed.filter(({ id }) => linked.includes(id) || delivered.includes(id))
    return {
        projects: await Promise.all(
            projects.map(async (project) => {
                const history = await ReleaseHistory.load(project, "production")
                const items = (await listAssociations(project, "production", history, { tasks: [taskId] })).items
                const { ids, startedAt, state } = history.releasesOf(taskId)
                return {
                    id: project.id,
                    name: project.name,
                    archived: project.archivedAt !== null,
                    confirmed: items.filter((item) => item.state === "confirmed"),
                    hypotheses: items.filter((item) => item.state === "hypothesis"),
                    releases: ids.map((release) => ({ id: release, label: history.label(release) ?? release, startedAt: startedAt.get(release) ?? "" })),
                    state,
                }
            }),
        ),
    }
}
