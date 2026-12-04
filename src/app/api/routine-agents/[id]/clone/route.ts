import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { requireAdminSession } from "@/features/auth/server/context"
import { routineCloneInputSchema } from "@/features/routine-agents/clone"
import { cloneRoutineAgent, getRoutineClonePreview } from "@/features/routine-agents/server/service"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** GET /api/routine-agents/[id]/clone — prévia do diálogo "Clonar" (nome sugerido, nomes usados e segredos do original). */
export const GET = withRoute<{ id: string }>(async ({ req, params }) => {
    await requireAdminSession(req)
    return ok(await getRoutineClonePreview(params.id))
})

/** POST /api/routine-agents/[id]/clone — cria o clone (OPE-252) e dispara o provisionamento dele. */
export const POST = withRoute<{ id: string }>(async ({ req, params }) => {
    await requireAdminSession(req)
    const body = await parseBody(req, routineCloneInputSchema())
    if (!body.ok) return body.response
    return ok(await cloneRoutineAgent(params.id, body.data, getLocalUser().id), { status: 201 })
})
