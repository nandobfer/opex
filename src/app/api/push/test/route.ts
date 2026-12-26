import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { testPushSchema } from "@/features/push/schemas"
import { sendTestPush } from "@/features/push/server/subscriptions"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/push/test — envia a notificação de teste ao dispositivo informado. */
export const POST = withRoute(async ({ req }) => {
    const body = await parseBody(req, testPushSchema)
    if (!body.ok) return body.response
    await sendTestPush(body.data.deviceId)
    return ok({ sent: true })
})
