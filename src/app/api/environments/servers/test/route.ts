import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { serverTestSchema } from "@/features/environments/server-schemas"
import { testServerConnection } from "@/features/environments/server/servers"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * POST /api/environments/servers/test — Testar conexão com o rascunho do formulário (segredos vazios = os
 * salvos de `serverId`): identidade do host, SSH, `docker version`, `docker compose version` e a pasta base.
 */
export const POST = withRoute(async ({ req }) => {
    const body = await parseBody(req, serverTestSchema)
    if (!body.ok) return body.response
    return ok(await testServerConnection(body.data), { headers: { "Cache-Control": "no-store" } })
})
