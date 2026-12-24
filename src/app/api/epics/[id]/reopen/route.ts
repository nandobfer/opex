import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { reopenEpicSchema } from "@/features/epics/execution/schemas"
import { reopenEpic } from "@/features/epics/server/service"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/epics/[id]/reopen — retoma o desenvolvimento num ciclo novo e recria a coluna, se ela foi removida. */
export const POST = withRoute<{ id: string }>(async ({ req, params }) => {
    const body = await parseBody(req, reopenEpicSchema)
    if (!body.ok) return body.response
    return ok(await reopenEpic(params.id, getLocalUser().id, body.data.reason || null))
})
