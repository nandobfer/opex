import { created, ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { dbConnect } from "@/lib/db"
import { requireAdminSession } from "@/features/auth/server/context"
import { createObservabilityProjectSchema } from "@/features/observability/project-schemas"
import { listProjects } from "@/features/observability/server/projects"
import { createObservabilityProject } from "@/features/observability/server/registry-write"
import { screenActor } from "@/features/observability/server/screen-actor"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** GET /api/observability/projects — projetos cadastrados e alvos descobertos, com a situação de cada fonte. */
export const GET = withRoute(async ({ req }) => {
    await requireAdminSession(req)
    await dbConnect()
    return ok(await listProjects({ kind: "owner" }, "production", Date.now()))
})

/** POST /api/observability/projects — cadastra um projeto que o Prometheus já coleta. */
export const POST = withRoute(async ({ req }) => {
    await requireAdminSession(req)
    const body = await parseBody(req, createObservabilityProjectSchema)
    if (!body.ok) return body.response
    return created(await createObservabilityProject(body.data, screenActor()))
})
