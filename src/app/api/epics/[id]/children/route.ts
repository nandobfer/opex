import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { linkEpicChildrenSchema, reorderEpicChildrenSchema, unlinkEpicChildrenSchema } from "@/features/epics/schemas"
import { linkChildren, reorderChildren, unlinkChildren } from "@/features/epics/server/children"
import { getEpic } from "@/features/epics/server/service"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/epics/[id]/children — vincula tarefas; a de outro épico só entra com `transfer: true`. */
export const POST = withRoute<{ id: string }>(async ({ req, params }) => {
    const body = await parseBody(req, linkEpicChildrenSchema)
    if (!body.ok) return body.response
    return ok(await linkChildren(params.id, body.data.taskIds, getLocalUser().id, { transfer: body.data.transfer, origins: body.data.origins }))
})

/** PUT /api/epics/[id]/children — nova ordem das tarefas. */
export const PUT = withRoute<{ id: string }>(async ({ req, params }) => {
    const body = await parseBody(req, reorderEpicChildrenSchema)
    if (!body.ok) return body.response
    await reorderChildren(params.id, body.data.order, getLocalUser().id)
    return ok(await getEpic(params.id))
})

/** DELETE /api/epics/[id]/children — desvincula tarefas (elas continuam onde estão). */
export const DELETE = withRoute<{ id: string }>(async ({ req, params }) => {
    const body = await parseBody(req, unlinkEpicChildrenSchema)
    if (!body.ok) return body.response
    return ok(await unlinkChildren(params.id, body.data.taskIds, getLocalUser().id))
})
