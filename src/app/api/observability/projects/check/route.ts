import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { requireAdminSession } from "@/features/auth/server/context"
import { checkObservabilityProjectSchema } from "@/features/observability/project-schemas"
import { checkObservabilityProject } from "@/features/observability/server/project-check"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/observability/projects/check — o que cada fonte devolve com estas escolhas, sem gravar nada. */
export const POST = withRoute(async ({ req }) => {
    await requireAdminSession(req)
    const body = await parseBody(req, checkObservabilityProjectSchema)
    if (!body.ok) return body.response
    return ok(await checkObservabilityProject(body.data))
})
