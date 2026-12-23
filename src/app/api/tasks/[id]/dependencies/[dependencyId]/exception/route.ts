import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { dependencyExceptionSchema } from "@/features/epics/schemas"
import { setDependencyException } from "@/features/epics/server/dependencies"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

type Params = { id: string; dependencyId: string }

/** PUT — libera esta dependência sem prova de merge, com motivo (só pela interface). */
export const PUT = withRoute<Params>(async ({ req, params }) => {
    const body = await parseBody(req, dependencyExceptionSchema)
    if (!body.ok) return body.response
    return ok(await setDependencyException(params.id, params.dependencyId, body.data.reason, getLocalUser()))
})

/** DELETE — desfaz a exceção: volta a valer a prova de merge. */
export const DELETE = withRoute<Params>(async ({ params }) => ok(await setDependencyException(params.id, params.dependencyId, null, getLocalUser())))
