import { notFoundResponse, ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { requireAdminSession } from "@/features/auth/server/context"
import { epicSettingsSchema, objectIdSchema } from "@/features/prognostic-agent/schemas"
import { getEpicSettings, saveEpicSettings } from "@/features/prognostic-agent/server/settings"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** GET /api/prognostic-agent/epics/[id]/settings — ajuste do épico e o padrão que ele herda. */
export const GET = withRoute<{ id: string }>(async ({ req, params }) => {
    await requireAdminSession(req)
    return objectIdSchema.safeParse(params.id).success ? ok(await getEpicSettings(params.id)) : notFoundResponse()
})

/** PUT /api/prognostic-agent/epics/[id]/settings — salva o ajuste; `settings: null` volta ao padrão do agente. */
export const PUT = withRoute<{ id: string }>(async ({ req, params }) => {
    await requireAdminSession(req)
    if (!objectIdSchema.safeParse(params.id).success) return notFoundResponse()
    const body = await parseBody(req, epicSettingsSchema)
    return body.ok ? ok(await saveEpicSettings(params.id, body.data.settings, getLocalUser())) : body.response
})
