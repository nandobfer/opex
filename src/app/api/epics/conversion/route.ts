import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { convertEpicSchema } from "@/features/epics/schemas"
import { startOperation } from "@/features/epics/server/operations"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/epics/conversion — converte uma tarefa em épico com o que foi revisado (retomável pela chave). */
export const POST = withRoute(async ({ req }) => {
    const body = await parseBody(req, convertEpicSchema)
    if (!body.ok) return body.response
    return ok(await startOperation({ kind: "convert", input: body.data }, getLocalUser().id))
})
