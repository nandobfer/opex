import { notFoundResponse, ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { requireAdminSession } from "@/features/auth/server/context"
import { saveMonitorSchema } from "@/features/prognostic-agent/monitor/schemas"
import { disableMonitor, getMonitor, saveMonitor } from "@/features/prognostic-agent/monitor/server/service"
import { objectIdSchema } from "@/features/prognostic-agent/schemas"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const known = (id: string) => objectIdSchema.safeParse(id).success

/** GET /api/prognostic-agent/epics/[id]/monitor — acompanhamento do épico: estado, agenda, orçamento e avisos. */
export const GET = withRoute<{ id: string }>(async ({ req, params }) => {
    await requireAdminSession(req)
    return known(params.id) ? ok(await getMonitor(params.id)) : notFoundResponse()
})

/** PUT /api/prognostic-agent/epics/[id]/monitor — ativa ou edita. `billing` autoriza a origem de cobrança mostrada na tela. */
export const PUT = withRoute<{ id: string }>(async ({ req, params }) => {
    await requireAdminSession(req)
    if (!known(params.id)) return notFoundResponse()
    const body = await parseBody(req, saveMonitorSchema)
    return body.ok ? ok(await saveMonitor(params.id, body.data, getLocalUser())) : body.response
})

/** DELETE /api/prognostic-agent/epics/[id]/monitor — desativa. A configuração e os avisos ficam guardados. */
export const DELETE = withRoute<{ id: string }>(async ({ req, params }) => {
    await requireAdminSession(req)
    if (!known(params.id)) return notFoundResponse()
    await disableMonitor(params.id, getLocalUser())
    return ok(await getMonitor(params.id))
})
