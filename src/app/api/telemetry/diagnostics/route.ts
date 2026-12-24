import { z } from "zod"
import { TELEMETRY_ENVIRONMENTS } from "@nandobfer/integracoes/telemetria"
import { ok, validationError } from "@/lib/api/responses"
import { withRoute } from "@/lib/api/route"
import { requireAdminSession } from "@/features/auth/server/context"
import { getTelemetryDiagnostics } from "@/features/telemetry/server/diagnostics"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const environmentSchema = z.enum(TELEMETRY_ENVIRONMENTS, "Ambiente inválido").optional()

/** GET /api/telemetry/diagnostics?environment=preview — sinais recebidos nas últimas 24 horas. */
export const GET = withRoute(async ({ req }) => {
    await requireAdminSession(req)
    const environment = environmentSchema.safeParse(req.nextUrl.searchParams.get("environment") ?? undefined)
    if (!environment.success) return validationError(environment.error)
    return ok(await getTelemetryDiagnostics(environment.data))
})
