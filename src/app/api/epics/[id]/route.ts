import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { updateEpicSchema } from "@/features/epics/schemas"
import { getEpic, updateEpic } from "@/features/epics/server/service"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** GET /api/epics/[id] — épico com o índice das tarefas (`id` é o da tarefa principal). */
export const GET = withRoute<{ id: string }>(async ({ params }) => ok(await getEpic(params.id)))

/** PATCH /api/epics/[id] — título, descrição, prioridade, cor, ícone e nome da coluna. */
export const PATCH = withRoute<{ id: string }>(async ({ req, params }) => {
    const body = await parseBody(req, updateEpicSchema)
    if (!body.ok) return body.response
    return ok(await updateEpic(params.id, body.data, getLocalUser().id))
})
