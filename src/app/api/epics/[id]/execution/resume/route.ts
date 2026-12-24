import { ok } from "@/lib/api/responses"
import { withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { resumeEpicExecution } from "@/features/epics/server/execution/commands"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/epics/[id]/execution/resume — retoma a execução pausada. */
export const POST = withRoute<{ id: string }>(async ({ params }) => ok(await resumeEpicExecution(params.id, getLocalUser().id)))
