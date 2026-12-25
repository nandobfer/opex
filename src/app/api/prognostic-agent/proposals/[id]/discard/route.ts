import { notFoundResponse, ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { requireAdminSession } from "@/features/auth/server/context"
import { discardProposalSchema, objectIdSchema } from "@/features/prognostic-agent/schemas"
import { discardProposal } from "@/features/prognostic-agent/server/proposals"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/prognostic-agent/proposals/[id]/discard — descarta com o motivo. */
export const POST = withRoute<{ id: string }>(async ({ req, params }) => {
    await requireAdminSession(req)
    if (!objectIdSchema.safeParse(params.id).success) return notFoundResponse()
    const body = await parseBody(req, discardProposalSchema)
    if (!body.ok) return body.response
    return ok(await discardProposal(params.id, body.data, getLocalUser()))
})
