import { ok } from "@/lib/api/responses"
import { DomainError, withRoute } from "@/lib/api/route"
import { loadDeployPage } from "@/features/environments/server/deploy-page"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** GET /api/environments/deploys/[deployId] — resumo do deploy (sem o log) e o nome do ambiente, para o modal (OPE-247). */
export const GET = withRoute<{ deployId: string }>(async ({ params }) => {
    const data = await loadDeployPage(params.deployId)
    if (!data) throw new DomainError(404, "Deploy não encontrado", "DEPLOY_NOT_FOUND")
    return ok(data)
})
