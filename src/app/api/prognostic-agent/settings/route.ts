import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { requireAdminSession } from "@/features/auth/server/context"
import { prognosticSettingsSchema } from "@/features/prognostic-agent/schemas"
import { engineStatus } from "@/features/prognostic-agent/server/consumption"
import { getAgentSettings, saveAgentSettings } from "@/features/prognostic-agent/server/settings"
import type { SettingsDto } from "@/features/prognostic-agent/types"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

async function current(): Promise<SettingsDto> {
    const saved = await getAgentSettings()
    const { ok: ready, reason } = await engineStatus(saved.settings)
    return { ...saved, check: { ok: ready, reason } }
}

/** GET /api/prognostic-agent/settings — configuração padrão do agente. */
export const GET = withRoute(async ({ req }) => {
    await requireAdminSession(req)
    return ok(await current())
})

/** PUT /api/prognostic-agent/settings — salva o padrão; vale para as próximas análises. */
export const PUT = withRoute(async ({ req }) => {
    await requireAdminSession(req)
    const body = await parseBody(req, prognosticSettingsSchema)
    if (!body.ok) return body.response
    await saveAgentSettings(body.data, getLocalUser())
    return ok(await current())
})
