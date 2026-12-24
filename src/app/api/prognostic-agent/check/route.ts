import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { requireAdminSession } from "@/features/auth/server/context"
import { prognosticSettingsSchema } from "@/features/prognostic-agent/schemas"
import { engineStatus } from "@/features/prognostic-agent/server/consumption"
import { dbConnect } from "@/lib/db"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/prognostic-agent/check — a configuração pode rodar agora? Motor, modelo, cota e teto. Não gasta IA. */
export const POST = withRoute(async ({ req }) => {
    await requireAdminSession(req)
    const body = await parseBody(req, prognosticSettingsSchema)
    if (!body.ok) return body.response
    await dbConnect()
    return ok(await engineStatus(body.data))
})
