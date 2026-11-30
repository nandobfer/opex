import { ok } from "@/lib/api/responses"
import { withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { bootstrapFileContent, deletePendingBootstrapFile } from "@/features/project-bootstrap/server/files"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** GET /api/project-bootstraps/files/[id] — conteúdo do arquivo de referência (`?download=1` sempre baixa; aceita `Range`). */
export const GET = withRoute<{ id: string }>(async ({ req, params }) => {
    return bootstrapFileContent(params.id, req.headers.get("range") ?? undefined)
})

/** DELETE /api/project-bootstraps/files/[id] — cancela o envio ou remove um arquivo ainda não enviado com a etapa 1 (409 depois). */
export const DELETE = withRoute<{ id: string }>(async ({ params }) => {
    await deletePendingBootstrapFile(params.id, getLocalUser().id)
    return ok({ id: params.id })
})
