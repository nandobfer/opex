import { created, ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { environmentServerInputSchema } from "@/features/environments/server-schemas"
import { createServer, listServers } from "@/features/environments/server/servers"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** GET /api/environments/servers — os servidores dos ambientes (o Servidor do Opex primeiro), sem segredos. */
export const GET = withRoute(async () => {
    return ok(await listServers())
})

/** POST /api/environments/servers — cria um servidor (a credencial é obrigatória). */
export const POST = withRoute(async ({ req }) => {
    const body = await parseBody(req, environmentServerInputSchema)
    if (!body.ok) return body.response
    return created(await createServer(body.data, getLocalUser().id))
})
