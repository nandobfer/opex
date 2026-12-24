import { ok, validationError } from "@/lib/api/responses"
import { withRoute } from "@/lib/api/route"
import { requireAdminSession } from "@/features/auth/server/context"
import { observabilitySourcesSchema } from "@/features/observability/project-schemas"
import { getProjectMetrics, listObservabilitySources } from "@/features/observability/server/metric-discovery"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** GET /api/observability/sources — alvos, sites, ambientes e repositórios; com `project`, as métricas que ele expõe. */
export const GET = withRoute(async ({ req }) => {
    await requireAdminSession(req)
    const query = observabilitySourcesSchema.safeParse(Object.fromEntries(req.nextUrl.searchParams))
    if (!query.success) return validationError(query.error)
    return ok(query.data.project ? await getProjectMetrics(query.data.project) : await listObservabilitySources())
})
