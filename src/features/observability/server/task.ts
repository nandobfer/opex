import { TELEMETRY_PROJECTS } from "@/features/telemetry/constants"
import { DomainError } from "@/lib/api/route"
import { dbConnect } from "@/lib/db"
import { DevTask } from "@/lib/db/models/DevTask"
import { OperationLink } from "@/lib/db/models/Observability"
import { Types } from "mongoose"
import type { TaskObservabilityDto } from "../types"
import { listAssociations } from "./associations"
import { projectsWithDelivery, ReleaseHistory } from "./releases"

/** Onde a entrega de uma tarefa está no ar e as operações ligadas a ela. */
export async function getTaskObservability(taskId: string): Promise<TaskObservabilityDto> {
    await dbConnect()
    if (!Types.ObjectId.isValid(taskId) || !(await DevTask.exists({ _id: taskId }))) throw new DomainError(404, "Tarefa não encontrada", "TASK_NOT_FOUND")
    const [linked, delivered] = await Promise.all([OperationLink.distinct("project", { taskId, state: { $ne: null } }), projectsWithDelivery(taskId)])
    const projects = TELEMETRY_PROJECTS.filter(({ id }) => linked.includes(id) || delivered.includes(id))
    return {
        projects: await Promise.all(
            projects.map(async ({ id, name }) => {
                const history = await ReleaseHistory.load(id, "production")
                const items = (await listAssociations(id, "production", history)).items.filter(({ task }) => task.id === taskId)
                const { ids, startedAt, state } = history.releasesOf(taskId)
                return {
                    id,
                    name,
                    confirmed: items.filter((item) => item.state === "confirmed"),
                    hypotheses: items.filter((item) => item.state === "hypothesis"),
                    releases: ids.map((release) => ({ id: release, label: history.label(release) ?? release, startedAt: startedAt.get(release) ?? "" })),
                    state,
                }
            }),
        ),
    }
}
