import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { environmentActionSchema } from "@/features/environments/schemas"
import { runEnvironmentAction } from "@/features/environments/server/deploy"
import { loadStartedDeploy } from "@/features/environments/server/deploy-page"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * POST /api/environments/[id]/actions — deploy/move (devolvem o id do deploy) ou up/down/restart/logs. Deploy iniciado
 * vem com o `progress` (em andamento: início e estimativa do `meta` do stream) ou o `finished` (já encerrado: o resumo
 * final) e o `serverNow`, para o card (OPE-247).
 */
export const POST = withRoute<{ id: string }>(async ({ req, params }) => {
    const body = await parseBody(req, environmentActionSchema)
    if (!body.ok) return body.response
    const result = await runEnvironmentAction(params.id, body.data, getLocalUser().id)
    const started = result.deployId ? await loadStartedDeploy(result.deployId) : { progress: null, finished: null }
    return ok({ ...result, ...started, serverNow: new Date().toISOString() })
})
