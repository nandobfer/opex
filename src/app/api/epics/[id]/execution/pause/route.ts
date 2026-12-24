import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { pauseEpicExecutionSchema } from "@/features/epics/execution/schemas"
import { pauseEpicExecution } from "@/features/epics/server/execution/commands"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/epics/[id]/execution/pause — para as aberturas automáticas; as mesas em andamento continuam. */
export const POST = withRoute<{ id: string }>(async ({ req, params }) => {
    const body = await parseBody(req, pauseEpicExecutionSchema)
    if (!body.ok) return body.response
    return ok(await pauseEpicExecution(params.id, body.data.reason ?? null, getLocalUser().id))
})
