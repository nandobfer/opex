import { ok } from "@/lib/api/responses"
import { withRoute } from "@/lib/api/route"
import { requireAdminSession } from "@/features/auth/server/context"
import { getTaskObservability } from "@/features/observability/server/task"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** GET /api/observability/tasks/[id] — versões no ar com a entrega e as operações ligadas a ela. */
export const GET = withRoute<{ id: string }>(async ({ req, params }) => {
    await requireAdminSession(req)
    return ok(await getTaskObservability(params.id))
})
