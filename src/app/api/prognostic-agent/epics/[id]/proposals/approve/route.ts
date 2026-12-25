import { notFoundResponse, ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { requireAdminSession } from "@/features/auth/server/context"
import { approveProposalsSchema, objectIdSchema } from "@/features/prognostic-agent/schemas"
import { approveProposals } from "@/features/prognostic-agent/server/conversion"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/prognostic-agent/epics/[id]/proposals/approve — cria as tarefas; o andamento fica em /api/epics/operations/[key]. */
export const POST = withRoute<{ id: string }>(async ({ req, params }) => {
    await requireAdminSession(req)
    if (!objectIdSchema.safeParse(params.id).success) return notFoundResponse()
    const body = await parseBody(req, approveProposalsSchema)
    if (!body.ok) return body.response
    return ok(await approveProposals(params.id, body.data, getLocalUser()))
})
