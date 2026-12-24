import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { graphMetricsBatchSchema } from "@/features/epics/graph/metrics"
import { recordGraphMetrics } from "@/features/epics/server/graph-metrics"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/epics/graph-metrics — lote de medições do grafo vindo do navegador do dono. */
export const POST = withRoute(async ({ req }) => {
    const body = await parseBody(req, graphMetricsBatchSchema)
    if (!body.ok) return body.response
    await recordGraphMetrics(body.data.metrics, req.headers.get("x-forwarded-host") ?? req.headers.get("host"))
    return ok({ recorded: body.data.metrics.length })
})
