import { ok } from "@/lib/api/responses"
import { withRoute } from "@/lib/api/route"
import { wantsSnapshot } from "@/features/agentic/server/stream-mode"
import { requireClientActor } from "@/features/auth/server/context"
import { openPortalDeployStream, portalDeploySnapshot } from "@/features/environments/server/portal-deploys"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * POST /api/cliente/ambientes/deploys/[deployId]/events — log do deploy de um ambiente do cliente em NDJSON (OPE-265).
 * `?snapshot=1`: só o retrato em JSON (`{ lines }`), como no dono.
 */
export const POST = withRoute<{ deployId: string }>(async ({ req, params }) => {
    const actor = await requireClientActor(req)
    if (wantsSnapshot(req)) return ok({ lines: await portalDeploySnapshot(actor.client, params.deployId) })
    return openPortalDeployStream(actor.client, params.deployId, req.signal)
})
