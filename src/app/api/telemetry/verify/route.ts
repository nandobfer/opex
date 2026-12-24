import { ok } from "@/lib/api/responses"
import { withRoute } from "@/lib/api/route"
import { requireAdminSession } from "@/features/auth/server/context"
import { getTelemetryCoverage } from "@/features/telemetry/server/coverage"
import { discoverTelemetry } from "@/features/telemetry/server/discovery"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/telemetry/verify — consulta o Prometheus e o Umami agora e devolve a cobertura atualizada. */
export const POST = withRoute(async ({ req }) => {
    await requireAdminSession(req)
    await discoverTelemetry()
    return ok(await getTelemetryCoverage())
})
