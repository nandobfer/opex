import { ok } from "@/lib/api/responses"
import { withRoute } from "@/lib/api/route"
import { getOperation, resumeOperation } from "@/features/epics/server/operations"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** GET /api/epics/operations/[key] — andamento da criação ou da conversão, item a item. */
export const GET = withRoute<{ key: string }>(async ({ params }) => ok(await getOperation(params.key)))

/** POST /api/epics/operations/[key] — tenta de novo só o que falta. */
export const POST = withRoute<{ key: string }>(async ({ params }) => ok(await resumeOperation(params.key)))
