import { ok } from "@/lib/api/responses"
import { withRoute } from "@/lib/api/route"
import type { PushConfigDto } from "@/features/push/schemas"
import { vapidPublicKey } from "@/features/push/server/vapid"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** GET /api/push — chave pública com que o navegador cria a inscrição. */
export const GET = withRoute(async () => ok<PushConfigDto>({ publicKey: await vapidPublicKey() }))
