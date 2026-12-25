import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { requireAdminSession } from "@/features/auth/server/context"
import { previewRunSchema } from "@/features/prognostic-agent/schemas"
import { previewRun } from "@/features/prognostic-agent/server/plan"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/prognostic-agent/preview — entregas, vínculos e configuração de uma nova análise. Não usa IA nem grava. */
export const POST = withRoute(async ({ req }) => {
    await requireAdminSession(req)
    const body = await parseBody(req, previewRunSchema)
    return body.ok ? ok(await previewRun(body.data)) : body.response
})
