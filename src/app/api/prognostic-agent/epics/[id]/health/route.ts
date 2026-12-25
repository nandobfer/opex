import { notFoundResponse, ok } from "@/lib/api/responses"
import { withRoute } from "@/lib/api/route"
import { telemetry } from "@/lib/telemetry/server"
import { requireAdminSession } from "@/features/auth/server/context"
import { objectIdSchema } from "@/features/prognostic-agent/schemas"
import { getEpicHealth } from "@/features/prognostic-agent/server/health"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** GET /api/prognostic-agent/epics/[id]/health — saúde de cada entrega do épico. */
export const GET = withRoute<{ id: string }>(async ({ req, params }) => {
    await requireAdminSession(req)
    return objectIdSchema.safeParse(params.id).success ? ok(await telemetry.measure("epics.health.read", () => getEpicHealth(params.id))) : notFoundResponse()
})
