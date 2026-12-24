import { z } from "zod"
import { ok, validationError } from "@/lib/api/responses"
import { withRoute } from "@/lib/api/route"
import { requireAdminSession } from "@/features/auth/server/context"
import { OBSERVABILITY_ENVIRONMENTS } from "@/features/observability/constants"
import { observabilityProjectSchema } from "@/features/observability/schemas"
import { getObservabilityOptions } from "@/features/observability/server/options"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const querySchema = z.object({ project: observabilityProjectSchema, environment: z.enum(OBSERVABILITY_ENVIRONMENTS, "Ambiente inválido").default("production") })

/** GET /api/observability/options?project=opex&environment=production — opções dos filtros. */
export const GET = withRoute(async ({ req }) => {
    await requireAdminSession(req)
    const query = querySchema.safeParse(Object.fromEntries(req.nextUrl.searchParams))
    if (!query.success) return validationError(query.error)
    return ok(await getObservabilityOptions(query.data.project, query.data.environment))
})
