import { ok } from "@/lib/api/responses"
import { withRoute } from "@/lib/api/route"
import { requireAdminSession } from "@/features/auth/server/context"
import { getTelemetryCoverage } from "@/features/telemetry/server/coverage"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** GET /api/telemetry/coverage — cadastro, instrumentação e coleta efetiva de cada projeto. */
export const GET = withRoute(async ({ req }) => {
    await requireAdminSession(req)
    return ok(await getTelemetryCoverage())
})
