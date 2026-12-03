import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { environmentActionSchema } from "@/features/environments/schemas"
import { runEnvironmentAction } from "@/features/environments/server/deploy"
import { loadDeployProgress } from "@/features/environments/server/estimate"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * POST /api/environments/[id]/actions — deploy/move (devolvem o id do deploy) ou up/down/restart/logs. Deploy iniciado
 * vem com o `progress` (início e estimativa do `meta` do stream) e o `serverNow`, para a barra do card (OPE-247).
 */
export const POST = withRoute<{ id: string }>(async ({ req, params }) => {
    const body = await parseBody(req, environmentActionSchema)
    if (!body.ok) return body.response
    const result = await runEnvironmentAction(params.id, body.data, getLocalUser().id)
    const progress = result.deployId ? await loadDeployProgress(result.deployId) : null
    return ok({ ...result, progress, serverNow: new Date().toISOString() })
})
