import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { importBodySchema } from "@/features/opencode-accounts/types"
import { previewImport } from "@/features/opencode-accounts/server/transfer"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST — situação de cada conta do arquivo (nova, atualiza, sem alteração…), sem gravar nem devolver segredos. */
export const POST = withRoute(async ({ req }) => {
    const body = await parseBody(req, importBodySchema)
    if (!body.ok) return body.response
    return ok(await previewImport(body.data.entries))
})
