import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { inspectKeySchema } from "@/features/environments/server-schemas"
import { inspectPrivateKey } from "@/features/environments/server/servers"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/environments/servers/inspect-key — tipo, impressão digital e conferência da passphrase da chave (nada gravado nem registrado). */
export const POST = withRoute(async ({ req }) => {
    const body = await parseBody(req, inspectKeySchema)
    if (!body.ok) return body.response
    return ok(await inspectPrivateKey(body.data), { headers: { "Cache-Control": "no-store" } })
})
