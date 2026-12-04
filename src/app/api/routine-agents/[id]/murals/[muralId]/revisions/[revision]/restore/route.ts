import { ok } from "@/lib/api/responses"
import { DomainError, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { requireAdminSession } from "@/features/auth/server/context"
import { restoreMuralRevision } from "@/features/routine-agents/server/murals/service"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

type Params = { id: string; muralId: string; revision: string }

/** POST — volta o layout ao de uma revisão do histórico, gravado como uma versão nova (OPE-256). */
export const POST = withRoute<Params>(async ({ req, params }) => {
    await requireAdminSession(req)
    const revision = Number(params.revision)
    if (!Number.isInteger(revision) || revision < 1) throw new DomainError(400, "Revisão do layout inválida.", "MURAL_REVISION_INVALID")
    return ok(await restoreMuralRevision({ kind: "owner", userId: getLocalUser().id, agentId: params.id }, params.muralId, revision))
})
