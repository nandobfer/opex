import { ok } from "@/lib/api/responses"
import { withRoute, DomainError, parseBody } from "@/lib/api/route"
import { getWorkbench } from "@/features/agentic/server/workflow"
import { pastVerifications } from "@/features/agentic/server/verification-service"
import { rerun } from "@/features/agentic/server/verification-watch"
import { AgenticWorkbench } from "@/lib/db/models/Agentic"
import { z } from "zod"

export const GET = withRoute<{ id: string }>(async ({ params }) => {
    await getWorkbench(params.id)
    return ok(await pastVerifications(params.id))
})
export const POST = withRoute<{ id: string }>(async ({ params, req }) => {
    const body = await parseBody(req, z.object({ id: z.string(), runAttempt: z.number() }))
    if (!body.ok) return body.response
    await getWorkbench(params.id)
    const doc = await AgenticWorkbench.findById(params.id).lean()
    const v = doc?.verification
    if (
        !doc ||
        !v ||
        v.status !== "failed" ||
        doc.stage !== "preview" ||
        v.waitingFix ||
        v.id !== body.data.id ||
        v.runAttempt !== body.data.runAttempt ||
        doc.pendingTurn
    )
        throw new DomainError(409, "Verificação desatualizada", "VERIFICATION_CHANGED")
    await rerun(doc, v)
    return ok(await getWorkbench(params.id))
})
