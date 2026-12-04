import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { requireAdminSession } from "@/features/auth/server/context"
import { muralDataUpdateSchema } from "@/features/routine-agents/murals/schemas"
import type { MuralPatchOp } from "@/features/routine-agents/murals/patch"
import { getMuralData, updateMuralData } from "@/features/routine-agents/server/murals/service"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

type Params = { id: string; muralId: string }

/** GET — dados do mural e a revisão (OPE-255). */
export const GET = withRoute<Params>(async ({ req, params }) => {
    await requireAdminSession(req)
    return ok(await getMuralData(params.id, params.muralId))
})

/** POST — interação do dono no mural (operações JSON Patch); devolve os dados gravados e a revisão nova. */
export const POST = withRoute<Params>(async ({ req, params }) => {
    await requireAdminSession(req)
    const body = await parseBody(req, muralDataUpdateSchema)
    if (!body.ok) return body.response
    const result = await updateMuralData({ kind: "owner", agentId: params.id, userId: getLocalUser().id }, params.muralId, body.data.ops as MuralPatchOp[], body.data.revisaoEsperada)
    return ok({ data: result.data, revision: result.revision })
})
