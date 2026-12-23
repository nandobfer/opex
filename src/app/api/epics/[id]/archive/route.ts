import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { closeEpicSchema } from "@/features/epics/schemas"
import { archiveEpic } from "@/features/epics/server/service"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/epics/[id]/archive — arquiva o épico sem concluir. */
export const POST = withRoute<{ id: string }>(async ({ req, params }) => {
    const body = await parseBody(req, closeEpicSchema)
    if (!body.ok) return body.response
    return ok(await archiveEpic(params.id, body.data, getLocalUser().id))
})
