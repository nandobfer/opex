import { ok } from "@/lib/api/responses"
import { withRoute } from "@/lib/api/route"
import { getEpicGraph } from "@/features/epics/server/graph-view"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** GET /api/epics/[id]/graph — nós, relações, mesas e divergências do épico (só banco local). */
export const GET = withRoute<{ id: string }>(async ({ params }) => ok(await getEpicGraph(params.id)))
