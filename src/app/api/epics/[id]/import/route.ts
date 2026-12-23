import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { importEpicIssuesSchema } from "@/features/epics/schemas"
import { importEpicIssues } from "@/features/epics/server/import"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/epics/[id]/import — traz issues do GitHub como tarefas do épico. */
export const POST = withRoute<{ id: string }>(async ({ req, params }) => {
    const body = await parseBody(req, importEpicIssuesSchema)
    if (!body.ok) return body.response
    return ok(await importEpicIssues(params.id, body.data.issues, getLocalUser().id, { transfer: body.data.transfer }))
})
