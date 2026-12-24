import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { requireAdminSession } from "@/features/auth/server/context"
import { updateObservabilityProjectSchema } from "@/features/observability/project-schemas"
import { getObservabilityProject, updateObservabilityProject } from "@/features/observability/server/registry-write"
import { screenActor } from "@/features/observability/server/screen-actor"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** GET /api/observability/projects/:id — o cadastro no formato da edição. */
export const GET = withRoute<{ id: string }>(async ({ req, params }) => {
    await requireAdminSession(req)
    return ok(await getObservabilityProject(params.id))
})

/** PUT /api/observability/projects/:id — altera só os campos enviados, sobre a versão lida. */
export const PUT = withRoute<{ id: string }>(async ({ req, params }) => {
    await requireAdminSession(req)
    const body = await parseBody(req, updateObservabilityProjectSchema)
    if (!body.ok) return body.response
    return ok(await updateObservabilityProject(params.id, body.data, screenActor()))
})
