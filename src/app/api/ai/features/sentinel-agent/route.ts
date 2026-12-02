import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { sentinelSettingsSchema } from "@/features/sentinel-agent/schemas"
import { getSentinelSettings, saveSentinelSettings } from "@/features/sentinel-agent/server/settings"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** GET /api/ai/features/sentinel-agent — configuração do Agente Sentinela (OPE-232) e se pode ser usado. */
export const GET = withRoute(async () => ok(await getSentinelSettings()))

/** PUT /api/ai/features/sentinel-agent — salva (confere no catálogo o redator e quem dá a nota). */
export const PUT = withRoute(async ({ req }) => {
    const body = await parseBody(req, sentinelSettingsSchema)
    if (!body.ok) return body.response
    return ok(await saveSentinelSettings(body.data, getLocalUser().id))
})
