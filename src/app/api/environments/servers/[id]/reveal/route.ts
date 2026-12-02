import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { revealSecretSchema } from "@/features/environments/server-schemas"
import { revealServerSecret } from "@/features/environments/server/servers"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * POST /api/environments/servers/[id]/reveal — "Visualizar" do dono: decifra um segredo na hora (senha, chave
 * ou passphrase), fora de cache e auditado como `REVELAR_SEGREDO` (só o nome do campo).
 */
export const POST = withRoute<{ id: string }>(async ({ req, params }) => {
    const body = await parseBody(req, revealSecretSchema)
    if (!body.ok) return body.response
    return ok(await revealServerSecret(params.id, body.data.field, getLocalUser().id), { headers: { "Cache-Control": "no-store" } })
})
