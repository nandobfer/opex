import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { linkVolumesSchema } from "@/features/environments/schemas"
import { linkEnvironmentVolumes } from "@/features/environments/server/deploy"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/environments/[id]/volumes/link — vincula ao ambiente os volumes sem dono que pararam um deploy (OPE-242). */
export const POST = withRoute<{ id: string }>(async ({ req, params }) => {
    const body = await parseBody(req, linkVolumesSchema)
    if (!body.ok) return body.response
    return ok(await linkEnvironmentVolumes(params.id, body.data.deployId, getLocalUser().id, undefined, { serverId: body.data.serverId, pendingId: body.data.pendingId }))
})
