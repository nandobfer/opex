import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { saveStructureSchema } from "@/features/epics/schemas"
import { startOperation } from "@/features/epics/server/operations"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * PUT /api/epics/[id]/structure — salva o rascunho do grafo (tarefas novas, vinculadas e dependências) de uma vez. Só com
 * dependências a resposta já traz o resultado; com tarefas novas a tela acompanha pela operação.
 */
export const PUT = withRoute<{ id: string }>(async ({ req, params }) => {
    const body = await parseBody(req, saveStructureSchema)
    if (!body.ok) return body.response
    return ok(await startOperation({ kind: "structure", epicId: params.id, input: body.data }, getLocalUser().id, { wait: !body.data.children.length }))
})
