import { publicOriginOf } from "@/lib/api/public-origin"
import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { registerPushSchema } from "@/features/push/schemas"
import { registerPushDevice } from "@/features/push/server/subscriptions"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/push/subscriptions — registra (ou confirma) a inscrição do dispositivo e devolve só o id. */
export const POST = withRoute(async ({ req }) => {
    const body = await parseBody(req, registerPushSchema)
    if (!body.ok) return body.response
    return ok(await registerPushDevice(body.data, publicOriginOf(req.headers, req.url), getLocalUser().id))
})
