import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { updateEpicExecutionSchema } from "@/features/epics/execution/schemas"
import { configureEpicExecution } from "@/features/epics/server/execution/commands"
import { getEpicExecution } from "@/features/epics/server/execution/view"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** GET /api/epics/[id]/execution — modo, limite, estado e a situação de cada entrega para a execução. */
export const GET = withRoute<{ id: string }>(async ({ params }) => ok(await getEpicExecution(params.id)))

/** PATCH /api/epics/[id]/execution — modo, limite em paralelo e fluxo. Nunca inicia nada. */
export const PATCH = withRoute<{ id: string }>(async ({ req, params }) => {
    const body = await parseBody(req, updateEpicExecutionSchema)
    if (!body.ok) return body.response
    return ok(await configureEpicExecution(params.id, body.data, getLocalUser().id))
})
