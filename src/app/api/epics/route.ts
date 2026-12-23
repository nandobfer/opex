import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { createEpicSchema } from "@/features/epics/schemas"
import { startOperation } from "@/features/epics/server/operations"
import { listEpics } from "@/features/epics/server/service"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** GET /api/epics — épicos com progresso e os bloqueios das filhas (quadro, tabela e filtros). */
export const GET = withRoute(async () => ok(await listEpics()))

/** POST /api/epics — começa a criação (ou retoma, com a mesma chave). O andamento fica em `/api/epics/operations/[key]`. */
export const POST = withRoute(async ({ req }) => {
    const body = await parseBody(req, createEpicSchema)
    if (!body.ok) return body.response
    return ok(await startOperation({ kind: "create", input: body.data }, getLocalUser().id))
})
