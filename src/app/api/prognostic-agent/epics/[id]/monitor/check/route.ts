import { notFoundResponse, ok } from "@/lib/api/responses"
import { withRoute } from "@/lib/api/route"
import { requireAdminSession } from "@/features/auth/server/context"
import { checkMonitorNow } from "@/features/prognostic-agent/monitor/server/service"
import { objectIdSchema } from "@/features/prognostic-agent/schemas"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/prognostic-agent/epics/[id]/monitor/check — confere se já há dados suficientes, sem IA e sem criar análise. */
export const POST = withRoute<{ id: string }>(async ({ req, params }) => {
    await requireAdminSession(req)
    return objectIdSchema.safeParse(params.id).success ? ok(await checkMonitorNow(params.id)) : notFoundResponse()
})
