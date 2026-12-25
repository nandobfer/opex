import { created, ok, validationError } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { requireAdminSession } from "@/features/auth/server/context"
import { listRunsSchema, startRunSchema } from "@/features/prognostic-agent/schemas"
import { listRuns, startRun } from "@/features/prognostic-agent/server/runs"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** GET /api/prognostic-agent/runs — análises, da mais nova para a mais antiga, com os filtros da tela. */
export const GET = withRoute(async ({ req }) => {
    await requireAdminSession(req)
    const query = listRunsSchema.safeParse(Object.fromEntries(req.nextUrl.searchParams))
    return query.success ? ok(await listRuns(query.data)) : validationError(query.error)
})

/** POST /api/prognostic-agent/runs — cria a análise e responde na hora; repetir a mesma chave devolve a mesma análise. */
export const POST = withRoute(async ({ req }) => {
    await requireAdminSession(req)
    const body = await parseBody(req, startRunSchema)
    if (!body.ok) return body.response
    const run = await startRun(body.data, getLocalUser())
    return run.created ? created(run) : ok(run)
})
