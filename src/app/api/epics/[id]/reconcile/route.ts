import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { reconcileEpicSchema } from "@/features/epics/schemas"
import { reconcileEpic } from "@/features/epics/server/sync"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/epics/[id]/reconcile — decide uma divergência: vale o Opex ou o GitHub. */
export const POST = withRoute<{ id: string }>(async ({ req, params }) => {
    const body = await parseBody(req, reconcileEpicSchema)
    if (!body.ok) return body.response
    return ok(await reconcileEpic(params.id, body.data, getLocalUser().id))
})
