import { ok } from "@/lib/api/responses"
import { DomainError, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { pushDeviceIdSchema } from "@/features/push/schemas"
import { removePushDevice } from "@/features/push/server/subscriptions"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** DELETE /api/push/subscriptions/:deviceId — o dispositivo deixa de receber avisos. */
export const DELETE = withRoute<{ deviceId: string }>(async ({ params }) => {
    const id = pushDeviceIdSchema.safeParse(params.deviceId)
    if (!id.success) throw new DomainError(400, "Dispositivo inválido", "VALIDATION_ERROR")
    await removePushDevice(id.data, getLocalUser().id)
    return ok({ id: id.data })
})
