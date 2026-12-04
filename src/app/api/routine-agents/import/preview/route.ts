import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { requireAdminSession } from "@/features/auth/server/context"
import { routineAgentsFileSchema } from "@/features/routine-agents/transfer"
import { previewRoutineImport } from "@/features/routine-agents/server/transfer"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST (o arquivo) — situação, nome final, diferenças e avisos de cada agente (OPE-257), sem gravar nada. */
export const POST = withRoute(async ({ req }) => {
    await requireAdminSession(req)
    const body = await parseBody(req, routineAgentsFileSchema)
    if (!body.ok) return body.response
    return ok(await previewRoutineImport(body.data))
})
