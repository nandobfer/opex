import { ok } from "@/lib/api/responses"
import { withRoute } from "@/lib/api/route"
import { getWorkbenchSentinel } from "@/features/sentinel-agent/server/decisions"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** GET /api/sentinel/workbenches/[id] — triagens, conferências de desvios e a Revisão humana da mesa (OPE-232). */
export const GET = withRoute<{ id: string }>(async ({ params }) => ok(await getWorkbenchSentinel(params.id)))
