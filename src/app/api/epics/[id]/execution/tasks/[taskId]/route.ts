import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { epicTaskExecutionSchema } from "@/features/epics/execution/schemas"
import { changeTaskExecution } from "@/features/epics/server/execution/commands"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/epics/[id]/execution/tasks/[taskId] — devolve a tarefa à automação ou tenta abrir a mesa de novo. */
export const POST = withRoute<{ id: string; taskId: string }>(async ({ req, params }) => {
    const body = await parseBody(req, epicTaskExecutionSchema)
    if (!body.ok) return body.response
    return ok(await changeTaskExecution(params.id, params.taskId, body.data.action, getLocalUser().id))
})
