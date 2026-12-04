import { ok } from "@/lib/api/responses"
import { withRoute } from "@/lib/api/route"
import { requireAdminSession } from "@/features/auth/server/context"
import { listMuralRevisions } from "@/features/routine-agents/server/murals/service"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

type Params = { id: string; muralId: string }

/** GET — histórico do layout do mural (OPE-256), da revisão mais nova para a mais antiga, sem o conteúdo. */
export const GET = withRoute<Params>(async ({ req, params }) => {
    await requireAdminSession(req)
    return ok(await listMuralRevisions(params.id, params.muralId))
})
