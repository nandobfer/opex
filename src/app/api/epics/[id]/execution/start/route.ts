import { ok } from "@/lib/api/responses"
import { withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { startEpicExecution } from "@/features/epics/server/execution/commands"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/epics/[id]/execution/start — "Iniciar épico": liga a execução automática. */
export const POST = withRoute<{ id: string }>(async ({ params }) => ok(await startEpicExecution(params.id, getLocalUser().id)))
