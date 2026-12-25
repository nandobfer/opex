import { notFoundResponse, ok } from "@/lib/api/responses"
import { withRoute } from "@/lib/api/route"
import { requireAdminSession } from "@/features/auth/server/context"
import { objectIdSchema } from "@/features/prognostic-agent/schemas"
import { getRun } from "@/features/prognostic-agent/server/runs"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** GET /api/prognostic-agent/runs/[id] — análise com etapas, medições, achados e propostas. */
export const GET = withRoute<{ id: string }>(async ({ req, params }) => {
    await requireAdminSession(req)
    return objectIdSchema.safeParse(params.id).success ? ok(await getRun(params.id)) : notFoundResponse()
})
