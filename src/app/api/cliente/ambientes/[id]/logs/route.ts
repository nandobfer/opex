import { ok } from "@/lib/api/responses"
import { withRoute } from "@/lib/api/route"
import { requireClientActor } from "@/features/auth/server/context"
import { readPortalEnvironmentLogs } from "@/features/environments/server/portal"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

type Params = { id: string }

/**
 * POST /api/cliente/ambientes/[id]/logs — últimas linhas dos logs do ambiente (OPE-265): qualquer usuário do cliente
 * vinculado; 404 nos ambientes de outro cliente ou sem vínculo.
 */
export const POST = withRoute<Params>(async ({ req, params }) => {
    const actor = await requireClientActor(req)
    return ok(await readPortalEnvironmentLogs(actor, params.id))
})
