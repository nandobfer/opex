import { ok } from "@/lib/api/responses"
import { withRoute } from "@/lib/api/route"
import { getEpicMetrics } from "@/features/epics/server/execution/metrics"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** GET /api/epics/[id]/metrics — progresso, horas, custos, revisões e evolução das entregas (só banco local). */
export const GET = withRoute<{ id: string }>(async ({ params }) => ok(await getEpicMetrics(params.id)))
