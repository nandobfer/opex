import { notFoundResponse, ok } from "@/lib/api/responses"
import { withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { requireAdminSession } from "@/features/auth/server/context"
import { setMonitorPaused } from "@/features/prognostic-agent/monitor/server/service"
import { objectIdSchema } from "@/features/prognostic-agent/schemas"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/prognostic-agent/epics/[id]/monitor/pause — suspende as reavaliações automáticas, sem interromper a análise em andamento nem as mesas. */
export const POST = withRoute<{ id: string }>(async ({ req, params }) => {
    await requireAdminSession(req)
    return objectIdSchema.safeParse(params.id).success ? ok(await setMonitorPaused(params.id, true, getLocalUser())) : notFoundResponse()
})
