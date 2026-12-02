import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { importBodySchema } from "@/features/opencode-accounts/types"
import { importAccounts } from "@/features/opencode-accounts/server/transfer"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST — grava no OpenCode as contas do arquivo (já sem as removidas na tela). */
export const POST = withRoute(async ({ req }) => {
    const body = await parseBody(req, importBodySchema)
    if (!body.ok) return body.response
    return ok(await importAccounts(body.data.entries, body.data.renew))
})
