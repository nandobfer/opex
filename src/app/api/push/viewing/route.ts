import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { pushViewingSchema, type PushViewingDto } from "@/features/push/schemas"
import { setPushViewing } from "@/features/push/server/subscriptions"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/push/viewing — mesa em foco no dispositivo, para decidir antes do envio se o aviso é preciso. */
export const POST = withRoute(async ({ req }) => {
    const body = await parseBody(req, pushViewingSchema)
    if (!body.ok) return body.response
    await setPushViewing(body.data)
    return ok<PushViewingDto>({ now: Date.now() })
})
