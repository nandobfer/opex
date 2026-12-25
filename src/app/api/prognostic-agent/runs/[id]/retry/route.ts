import { created, notFoundResponse, ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { requireAdminSession } from "@/features/auth/server/context"
import { objectIdSchema, retryRunSchema } from "@/features/prognostic-agent/schemas"
import { retryRun } from "@/features/prognostic-agent/server/runs"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/prognostic-agent/runs/[id]/retry — nova análise com o mesmo recorte, período e configuração. */
export const POST = withRoute<{ id: string }>(async ({ req, params }) => {
    await requireAdminSession(req)
    if (!objectIdSchema.safeParse(params.id).success) return notFoundResponse()
    const body = await parseBody(req, retryRunSchema)
    if (!body.ok) return body.response
    const run = await retryRun(params.id, body.data.key, getLocalUser())
    return run.created ? created(run) : ok(run)
})
