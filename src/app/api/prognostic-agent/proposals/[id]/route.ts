import { notFoundResponse, ok, validationError } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { requireAdminSession } from "@/features/auth/server/context"
import { editProposalSchema, objectIdSchema, proposalDependenciesSchema } from "@/features/prognostic-agent/schemas"
import { editProposal, getProposal } from "@/features/prognostic-agent/server/proposals"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** GET /api/prognostic-agent/proposals/[id]?dependencies=<id>,<id> — evidência, destino e a descrição que a aprovação gravaria. */
export const GET = withRoute<{ id: string }>(async ({ req, params }) => {
    await requireAdminSession(req)
    if (!objectIdSchema.safeParse(params.id).success) return notFoundResponse()
    const dependencies = proposalDependenciesSchema.safeParse(req.nextUrl.searchParams.get("dependencies") ?? "")
    return dependencies.success ? ok(await getProposal(params.id, dependencies.data)) : validationError(dependencies.error)
})

/** PATCH /api/prognostic-agent/proposals/[id] — texto do dono; recusado se a proposta mudou desde que foi aberta. */
export const PATCH = withRoute<{ id: string }>(async ({ req, params }) => {
    await requireAdminSession(req)
    if (!objectIdSchema.safeParse(params.id).success) return notFoundResponse()
    const body = await parseBody(req, editProposalSchema)
    if (!body.ok) return body.response
    return ok(await editProposal(params.id, body.data, getLocalUser()))
})
