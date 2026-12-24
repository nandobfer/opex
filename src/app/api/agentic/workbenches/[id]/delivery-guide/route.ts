import { ok } from "@/lib/api/responses"
import { withRoute } from "@/lib/api/route"
import { getDeliveryGuide, requestDeliveryGuide } from "@/features/delivery-guide/server/guides"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** GET /api/agentic/workbenches/[id]/delivery-guide — guia da versão atual da mesa (aba "Entregue"). */
export const GET = withRoute<{ id: string }>(async ({ params }) => ok(await getDeliveryGuide(params.id)))

/** POST /api/agentic/workbenches/[id]/delivery-guide — gera o guia que falta ou tenta novamente. */
export const POST = withRoute<{ id: string }>(async ({ params }) => ok(await requestDeliveryGuide(params.id)))
