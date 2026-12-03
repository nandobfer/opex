import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { sentinelSaveRevisionSchema, sentinelSettingsSchema } from "@/features/sentinel-agent/schemas"
import { getSentinelSettings, saveSentinelSettings } from "@/features/sentinel-agent/server/settings"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** GET /api/ai/features/sentinel-agent — configuração do Agente Sentinela (OPE-232) e se pode ser usado. */
export const GET = withRoute(async () => ok(await getSentinelSettings()))

/**
 * PUT /api/ai/features/sentinel-agent — salva (confere no catálogo o redator e quem dá a nota). O corpo leva também a
 * `revision` que o formulário carregou: configuração mudada desde então responde 409 `SENTINEL_SETTINGS_STALE`.
 */
export const PUT = withRoute(async ({ req }) => {
    const revision = await parseBody(req.clone(), sentinelSaveRevisionSchema)
    if (!revision.ok) return revision.response
    const body = await parseBody(req, sentinelSettingsSchema)
    if (!body.ok) return body.response
    return ok(await saveSentinelSettings(body.data, getLocalUser().id, revision.data.revision))
})
