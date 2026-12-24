import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { requireAdminSession } from "@/features/auth/server/context"
import { observabilityReadSchema } from "@/features/observability/schemas"
import { runObservabilityRead } from "@/features/observability/server/contract"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/observability/read — consulta do contrato de leitura; POST porque os filtros não cabem com folga na URL. */
export const POST = withRoute(async ({ req }) => {
    await requireAdminSession(req)
    const body = await parseBody(req, observabilityReadSchema)
    if (!body.ok) return body.response
    return ok(await runObservabilityRead(body.data, { kind: "owner" }))
})
