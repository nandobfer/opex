import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { deviationAnswerSchema } from "@/features/sentinel-agent/schemas"
import { answerDeviation } from "@/features/sentinel-agent/server/decisions"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** PUT /api/sentinel/reviews/[id]/deviations/[deviationId] — resposta a um desvio (Manter, Reverter ao plano ou Outra resposta). */
export const PUT = withRoute<{ id: string; deviationId: string }>(async ({ req, params }) => {
    const body = await parseBody(req, deviationAnswerSchema)
    if (!body.ok) return body.response
    return ok(await answerDeviation(params.id, params.deviationId, body.data))
})
