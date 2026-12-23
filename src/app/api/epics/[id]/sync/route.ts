import { ok } from "@/lib/api/responses"
import { withRoute } from "@/lib/api/route"
import { syncEpic } from "@/features/epics/server/sync"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/epics/[id]/sync — reenvia o que falhou, compara com o GitHub e confere as entregas. */
export const POST = withRoute<{ id: string }>(async ({ params }) => ok(await syncEpic(params.id)))
