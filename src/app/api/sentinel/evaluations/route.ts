import { ok, validationError } from "@/lib/api/responses"
import { withRoute } from "@/lib/api/route"
import { evaluationListQuerySchema } from "@/features/sentinel-agent/schemas"
import { listEvaluations } from "@/features/sentinel-agent/server/evaluations"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** GET /api/sentinel/evaluations?q&kinds&outcomes&centrals&from&to&page&limit — triagens e conferências de todas as mesas. */
export const GET = withRoute(async ({ req }) => {
    const params = req.nextUrl.searchParams
    const keys = ["q", "kinds", "outcomes", "centrals", "from", "to", "page", "limit"] as const
    const query = evaluationListQuerySchema.safeParse(Object.fromEntries(keys.map((key) => [key, params.get(key) ?? undefined])))
    if (!query.success) return validationError(query.error)
    return ok(await listEvaluations(query.data))
})
