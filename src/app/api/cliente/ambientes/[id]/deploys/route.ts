import { ok } from "@/lib/api/responses"
import { withRoute } from "@/lib/api/route"
import { requireClientActor } from "@/features/auth/server/context"
import { listPortalDeploys } from "@/features/environments/server/portal-deploys"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** GET /api/cliente/ambientes/[id]/deploys — histórico de deploys de um ambiente do cliente (sem o log; OPE-265). */
export const GET = withRoute<{ id: string }>(async ({ req, params }) => {
    const actor = await requireClientActor(req)
    return ok(await listPortalDeploys(actor.client, params.id))
})
