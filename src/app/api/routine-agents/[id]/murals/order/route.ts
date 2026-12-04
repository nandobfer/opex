import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { requireAdminSession } from "@/features/auth/server/context"
import { muralReorderSchema } from "@/features/routine-agents/murals/schemas"
import { reorderMurals } from "@/features/routine-agents/server/murals/service"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

type Params = { id: string }

/** PUT /api/routine-agents/[id]/murals/order — ordem das abas dos murais DESTE agente (OPE-256). */
export const PUT = withRoute<Params>(async ({ req, params }) => {
    await requireAdminSession(req)
    const body = await parseBody(req, muralReorderSchema)
    if (!body.ok) return body.response
    return ok(await reorderMurals({ kind: "owner", userId: getLocalUser().id, agentId: params.id }, params.id, body.data.ids))
})
