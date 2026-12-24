import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { requireAdminSession } from "@/features/auth/server/context"
import { projectVersionBodySchema } from "@/features/observability/project-schemas"
import { restoreObservabilityProject } from "@/features/observability/server/registry-write"
import { screenActor } from "@/features/observability/server/screen-actor"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/observability/projects/:id/restore — volta a coletar; o período arquivado continua como lacuna. */
export const POST = withRoute<{ id: string }>(async ({ req, params }) => {
    await requireAdminSession(req)
    const body = await parseBody(req, projectVersionBodySchema)
    if (!body.ok) return body.response
    return ok(await restoreObservabilityProject(params.id, body.data.version, screenActor()))
})
