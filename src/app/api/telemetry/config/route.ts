import { ok } from "@/lib/api/responses"
import { withRoute } from "@/lib/api/route"
import { requireAdminSession } from "@/features/auth/server/context"
import { syncTelemetrySettings } from "@/features/telemetry/server/settings"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** GET /api/telemetry/config — coleta em vigor neste ambiente; aplica na hora o que acabou de ser salvo. */
export const GET = withRoute(async ({ req }) => {
    await requireAdminSession(req)
    return ok(await syncTelemetrySettings())
})
