import { ok } from "@/lib/api/responses"
import { withRoute } from "@/lib/api/route"
import { listEpicGallery } from "@/features/epics/server/gallery"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** GET /api/epics/gallery — épicos com contadores, mesas e o grafo mínimo das miniaturas (só banco local). */
export const GET = withRoute(async () => ok(await listEpicGallery()))
