import { notFoundResponse, ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { requireAdminSession } from "@/features/auth/server/context"
import { authorizeMonitorSchema } from "@/features/prognostic-agent/monitor/schemas"
import { authorizeMonitor } from "@/features/prognostic-agent/monitor/server/service"
import { objectIdSchema } from "@/features/prognostic-agent/schemas"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/prognostic-agent/epics/[id]/monitor/authorize — confirma a nova origem de cobrança; 409 se ela mudou desde a leitura. */
export const POST = withRoute<{ id: string }>(async ({ req, params }) => {
    await requireAdminSession(req)
    if (!objectIdSchema.safeParse(params.id).success) return notFoundResponse()
    const body = await parseBody(req, authorizeMonitorSchema)
    return body.ok ? ok(await authorizeMonitor(params.id, body.data.billing, getLocalUser())) : body.response
})
