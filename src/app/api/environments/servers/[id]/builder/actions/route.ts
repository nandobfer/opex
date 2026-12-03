import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { builderActionSchema } from "@/features/environments/schemas"
import { resolveEnvServer } from "@/features/environments/server/access"
import { runBuilderAction } from "@/features/environments/server/builder"
import { runEnvHost } from "@/features/environments/server/settings"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/environments/servers/[id]/builder/actions — criar, levantar, derrubar, recriar ou apagar o builder deste servidor (OPE-242). */
export const POST = withRoute<{ id: string }>(async ({ req, params }) => {
    const body = await parseBody(req, builderActionSchema)
    if (!body.ok) return body.response
    const server = await resolveEnvServer(params.id)
    return ok(await runBuilderAction(body.data, getLocalUser().id, runEnvHost, server.id))
})
