import { fail, ok, validationError } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { requireAdminSession } from "@/features/auth/server/context"
import { muralDeleteSchema, muralOwnerUpdateSchema } from "@/features/routine-agents/murals/schemas"
import { deleteMural, getMural, updateMuralAccess } from "@/features/routine-agents/server/murals/service"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

type Params = { id: string; muralId: string }

const ownerOf = (agentId: string) => ({ kind: "owner" as const, userId: getLocalUser().id, agentId })

/** GET /api/routine-agents/[id]/murals/[muralId] — meta, layout e o CSS do tema gerado para o layout (OPE-255). */
export const GET = withRoute<Params>(async ({ req, params }) => {
    await requireAdminSession(req)
    return ok(await getMural(params.id, params.muralId))
})

/** PATCH — o dono edita nome, descrição e agentes com acesso (OPE-256; ao menos um agente). */
export const PATCH = withRoute<Params>(async ({ req, params }) => {
    await requireAdminSession(req)
    const body = await parseBody(req, muralOwnerUpdateSchema)
    if (!body.ok) return body.response
    const { revisaoEsperada, agentIdsEsperados, ...input } = body.data
    return ok(await updateMuralAccess(ownerOf(params.id), params.muralId, { ...input, expectedAgentIds: agentIdsEsperados }, revisaoEsperada))
})

/**
 * DELETE — exclui o mural de todos os agentes (dados, erros e histórico do layout; OPE-256). Corpo opcional
 * `{ agentIdsEsperados }`: o acesso que o dono confirmou; se mudou, 409 `MURAL_ACCESS_CHANGED` e nada é excluído.
 */
export const DELETE = withRoute<Params>(async ({ req, params }) => {
    await requireAdminSession(req)
    const text = await req.text()
    let raw: unknown = {}
    try {
        raw = text.trim() ? JSON.parse(text) : {}
    } catch {
        return fail(400, "Corpo da requisição inválido", "INVALID_JSON")
    }
    const parsed = muralDeleteSchema.safeParse(raw)
    if (!parsed.success) return validationError(parsed.error)
    return ok(await deleteMural(ownerOf(params.id), params.muralId, { expectedAgentIds: parsed.data.agentIdsEsperados }))
})
