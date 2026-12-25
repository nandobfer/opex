import { notFoundResponse, ok } from "@/lib/api/responses"
import { withRoute } from "@/lib/api/route"
import { requireAdminSession } from "@/features/auth/server/context"
import { objectIdSchema } from "@/features/prognostic-agent/schemas"
import { getDeliveryHealth } from "@/features/prognostic-agent/server/health"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** GET /api/prognostic-agent/epics/[id]/health/[taskId] — aba Saúde de uma entrega (ou do épico, com o id da tarefa principal). */
export const GET = withRoute<{ id: string; taskId: string }>(async ({ req, params }) => {
    await requireAdminSession(req)
    if (![params.id, params.taskId].every((id) => objectIdSchema.safeParse(id).success)) return notFoundResponse()
    return ok(await getDeliveryHealth(params.id, params.taskId))
})
