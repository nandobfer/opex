import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { requireAdminSession } from "@/features/auth/server/context"
import { routineImportBodySchema } from "@/features/routine-agents/transfer"
import { importRoutineAgents } from "@/features/routine-agents/server/transfer"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST `{ total, exportedAt, items }` — cria os agentes marcados (OPE-257): pausados, com os agendados desligados. */
export const POST = withRoute(async ({ req }) => {
    await requireAdminSession(req)
    const body = await parseBody(req, routineImportBodySchema)
    if (!body.ok) return body.response
    return ok(await importRoutineAgents(body.data, getLocalUser().id), { status: 201 })
})
