import { notFoundResponse, ok } from "@/lib/api/responses"
import { withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { requireAdminSession } from "@/features/auth/server/context"
import { objectIdSchema } from "@/features/prognostic-agent/schemas"
import { cancelRun } from "@/features/prognostic-agent/server/runs"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/prognostic-agent/runs/[id]/cancel — cancela a análise; sem efeito numa já encerrada. */
export const POST = withRoute<{ id: string }>(async ({ req, params }) => {
    await requireAdminSession(req)
    return objectIdSchema.safeParse(params.id).success ? ok(await cancelRun(params.id, getLocalUser())) : notFoundResponse()
})
