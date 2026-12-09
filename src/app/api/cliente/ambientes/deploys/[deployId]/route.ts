import { ok } from "@/lib/api/responses"
import { withRoute } from "@/lib/api/route"
import { requireClientActor } from "@/features/auth/server/context"
import { loadPortalDeploy } from "@/features/environments/server/portal-deploys"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** GET /api/cliente/ambientes/deploys/[deployId] — resumo do deploy de um ambiente do cliente, para o modal (OPE-265). */
export const GET = withRoute<{ deployId: string }>(async ({ req, params }) => {
    const actor = await requireClientActor(req)
    return ok(await loadPortalDeploy(actor.client, params.deployId))
})
