import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { startEpicTasksSchema } from "@/features/epics/execution/schemas"
import { startEpicTasks } from "@/features/epics/server/execution/commands"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/epics/[id]/execution/selection — "Iniciar disponíveis": põe as entregas escolhidas na fila. */
export const POST = withRoute<{ id: string }>(async ({ req, params }) => {
    const body = await parseBody(req, startEpicTasksSchema)
    if (!body.ok) return body.response
    return ok(await startEpicTasks(params.id, body.data.taskIds, getLocalUser().id))
})
