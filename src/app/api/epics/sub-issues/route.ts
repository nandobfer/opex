import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { parseIssueRef } from "@/features/epics/keys"
import { subIssuesSchema } from "@/features/epics/schemas"
import { discoverSubIssues } from "@/features/epics/server/sub-issues"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/epics/sub-issues — sub-issues de uma issue, para escolher no assistente de criação. Só leitura. */
export const POST = withRoute(async ({ req }) => {
    const body = await parseBody(req, subIssuesSchema)
    if (!body.ok) return body.response
    return ok(await discoverSubIssues(parseIssueRef(body.data.issue)!))
})
