import { created, ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { requireAdminSession } from "@/features/auth/server/context"
import { muralOwnerFormSchema } from "@/features/routine-agents/murals/schemas"
import { createMuralAsOwner, listMurals } from "@/features/routine-agents/server/murals/service"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

type Params = { id: string }

/** GET /api/routine-agents/[id]/murals — murais do agente (OPE-255), na ordem das abas dele. */
export const GET = withRoute<Params>(async ({ req, params }) => {
    await requireAdminSession(req)
    return ok(await listMurals(params.id))
})

/** POST — o dono cria um mural vazio (OPE-256), com os agentes com acesso (o agente da tela vem marcado na tela). */
export const POST = withRoute<Params>(async ({ req }) => {
    await requireAdminSession(req)
    const body = await parseBody(req, muralOwnerFormSchema)
    if (!body.ok) return body.response
    const mural = await createMuralAsOwner({ kind: "owner", userId: getLocalUser().id }, { nome: body.data.nome, descricao: body.data.descricao, agentIds: body.data.agentIds })
    return created(mural)
})
