import { z } from "zod"
import { ok, validationError } from "@/lib/api/responses"
import { withRoute } from "@/lib/api/route"
import { requireAdminSession } from "@/features/auth/server/context"
import { observabilityProjectSchema } from "@/features/observability/schemas"
import { getPanelHealth } from "@/features/observability/server/health"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const querySchema = z.object({ project: observabilityProjectSchema })

/** GET /api/observability/health?project=opex — desempenho do painel e andamento da consolidação. */
export const GET = withRoute(async ({ req }) => {
    await requireAdminSession(req)
    const query = querySchema.safeParse(Object.fromEntries(req.nextUrl.searchParams))
    if (!query.success) return validationError(query.error)
    return ok(await getPanelHealth(query.data.project))
})
