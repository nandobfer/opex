import { ok } from "@/lib/api/responses"
import { withRoute } from "@/lib/api/route"
import { syncTaskDependencies } from "@/features/epics/server/sync"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/tasks/[id]/dependencies/sync — "Verificar de novo": reenvia falhas e confere as entregas no GitHub. */
export const POST = withRoute<{ id: string }>(async ({ params }) => ok(await syncTaskDependencies(params.id)))
