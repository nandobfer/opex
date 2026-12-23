import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { setDependenciesSchema } from "@/features/epics/schemas"
import { getTaskDependencies } from "@/features/epics/server/dependencies"
import { applyTaskLinks } from "@/features/epics/server/task-links"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** GET /api/tasks/[id]/dependencies — o que bloqueia a tarefa e o que ela desbloqueia. */
export const GET = withRoute<{ id: string }>(async ({ params }) => ok(await getTaskDependencies(params.id)))

/** PUT /api/tasks/[id]/dependencies — lista completa de bloqueadoras. */
export const PUT = withRoute<{ id: string }>(async ({ req, params }) => {
    const body = await parseBody(req, setDependenciesSchema)
    if (!body.ok) return body.response
    await applyTaskLinks(params.id, { blockers: body.data.blockers }, getLocalUser().id)
    return ok(await getTaskDependencies(params.id))
})
