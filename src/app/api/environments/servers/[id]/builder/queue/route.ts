import { ok } from "@/lib/api/responses"
import { DomainError, parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { buildQueueReleaseSchema } from "@/features/environments/schemas"
import { resolveEnvServer } from "@/features/environments/server/access"
import { releaseBuildQueue } from "@/features/environments/server/builder"
import { runEnvHost } from "@/features/environments/server/settings"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/environments/servers/[id]/builder/queue — libera a fila do build presa a um job que o Opex não consegue conferir (OPE-242). */
export const POST = withRoute<{ id: string }>(async ({ req, params }) => {
    const body = await parseBody(req, buildQueueReleaseSchema)
    if (!body.ok) return body.response
    const server = await resolveEnvServer(params.id)
    if (!server.id) throw new DomainError(422, "O Servidor do Opex usa a fila das mesas: não há reserva para liberar", "BUILD_QUEUE_NOT_REMOTE")
    return ok(await releaseBuildQueue(server.id, body.data.jobId, getLocalUser().id, runEnvHost))
})
