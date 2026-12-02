import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { environmentServerInputSchema } from "@/features/environments/server-schemas"
import { deleteServer, getServer, updateServer } from "@/features/environments/server/servers"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export const GET = withRoute<{ id: string }>(async ({ params }) => {
    return ok(await getServer(params.id))
})

/** PUT /api/environments/servers/[id] — segredo vazio mantém o salvo; mudar host ou porta sem impressão nova limpa a identidade. */
export const PUT = withRoute<{ id: string }>(async ({ req, params }) => {
    const body = await parseBody(req, environmentServerInputSchema)
    if (!body.ok) return body.response
    return ok(await updateServer(params.id, body.data, getLocalUser().id))
})

/** DELETE /api/environments/servers/[id] — o Servidor do Opex (422) e servidor em uso (409, com a lista) são recusados. */
export const DELETE = withRoute<{ id: string }>(async ({ params }) => {
    await deleteServer(params.id, getLocalUser().id)
    return ok({ id: params.id })
})
