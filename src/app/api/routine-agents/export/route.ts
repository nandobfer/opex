import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { requireAdminSession } from "@/features/auth/server/context"
import { routineExportBodySchema } from "@/features/routine-agents/transfer"
import { exportRoutineAgents } from "@/features/routine-agents/server/transfer"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST `{ ids }` — JSON dos agentes escolhidos (OPE-257), com os nomes dos segredos e nunca os valores. */
export const POST = withRoute(async ({ req }) => {
    await requireAdminSession(req)
    const body = await parseBody(req, routineExportBodySchema)
    if (!body.ok) return body.response
    return ok(await exportRoutineAgents(body.data.ids, getLocalUser().id))
})
