import { ok } from "@/lib/api/responses"
import { withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { reopenEpic } from "@/features/epics/server/service"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/epics/[id]/reopen — reabre o épico e recria a coluna, se ela foi removida. */
export const POST = withRoute<{ id: string }>(async ({ params }) => ok(await reopenEpic(params.id, getLocalUser().id)))
