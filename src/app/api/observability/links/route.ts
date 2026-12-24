import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { requireAdminSession } from "@/features/auth/server/context"
import { operationLinkSchema } from "@/features/observability/schemas"
import { setOperationLink } from "@/features/observability/server/links"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** PUT /api/observability/links — confirma, recusa ou desfaz o vínculo de uma operação com uma entrega. */
export const PUT = withRoute(async ({ req }) => {
    await requireAdminSession(req)
    const body = await parseBody(req, operationLinkSchema)
    if (!body.ok) return body.response
    return ok(await setOperationLink(body.data, getLocalUser().id))
})
