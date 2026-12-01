import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { decisionAnswerSchema } from "@/features/sentinel-agent/schemas"
import { answerDecision } from "@/features/sentinel-agent/server/decisions"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** PUT /api/sentinel/triages/[id]/decisions/[decisionId] — resposta do dono (409 fora da triagem vigente ou de "Plano pronto"). */
export const PUT = withRoute<{ id: string; decisionId: string }>(async ({ req, params }) => {
    const body = await parseBody(req, decisionAnswerSchema)
    if (!body.ok) return body.response
    return ok(await answerDecision(params.id, params.decisionId, body.data))
})
