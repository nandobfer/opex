import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { requireAdminSession } from "@/features/auth/server/context"
import { muralErrorReportSchema } from "@/features/routine-agents/murals/schemas"
import { reportMuralError } from "@/features/routine-agents/server/murals/service"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

type Params = { id: string; muralId: string }

/** POST — erro de JS do layout relatado pela aba do mural (OPE-255); o agente lê em `read_mural_errors`. */
export const POST = withRoute<Params>(async ({ req, params }) => {
    await requireAdminSession(req)
    const body = await parseBody(req, muralErrorReportSchema)
    if (!body.ok) return body.response
    return ok(await reportMuralError(params.id, params.muralId, body.data))
})
