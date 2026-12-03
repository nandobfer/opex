import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { environmentsBuilderSchema } from "@/features/environments/schemas"
import { resolveEnvServer } from "@/features/environments/server/access"
import { getBuilderStatus, saveBuilderConfig } from "@/features/environments/server/builder"
import { runEnvHost } from "@/features/environments/server/settings"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** GET /api/environments/servers/[id]/builder — estado do builder do buildx deste servidor (OPE-242). */
export const GET = withRoute<{ id: string }>(async ({ params }) => {
    const server = await resolveEnvServer(params.id)
    return ok(await getBuilderStatus(runEnvHost, server.id))
})

/** PUT /api/environments/servers/[id]/builder — salva e aplica a configuração do builder deste servidor. */
export const PUT = withRoute<{ id: string }>(async ({ req, params }) => {
    const body = await parseBody(req, environmentsBuilderSchema)
    if (!body.ok) return body.response
    const server = await resolveEnvServer(params.id)
    return ok(await saveBuilderConfig(body.data, getLocalUser().id, runEnvHost, server.id))
})
