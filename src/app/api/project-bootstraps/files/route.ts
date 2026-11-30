import { created } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { reserveChatFileSchema } from "@/lib/chat-files/kind"
import { reserveBootstrapFile } from "@/features/project-bootstrap/server/files"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * POST /api/project-bootstraps/files — reserva o envio de um arquivo de referência da etapa 1 (nome,
 * tamanho e tipo) e devolve a URL assinada do PUT direto no Storage S3. Qualquer tipo, sem teto de
 * quantidade; 413 `BOOTSTRAP_FILE_TOO_LARGE` acima de 100 MB. Depois do PUT, confirme em
 * `POST /api/project-bootstraps/files/[id]/complete` e envie o id em `fileIds` do `POST /api/project-bootstraps`.
 * Sem uso, o arquivo some em 24 h.
 */
export const POST = withRoute(async ({ req }) => {
    const body = await parseBody(req, reserveChatFileSchema)
    if (!body.ok) return body.response
    return created(await reserveBootstrapFile(body.data))
})
