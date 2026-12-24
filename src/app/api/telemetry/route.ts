import type { NextRequest } from "next/server"
import { isSameOrigin, type TelemetryRejection } from "@nandobfer/integracoes/telemetria/server"
import { fail } from "@/lib/api/responses"
import { logApiError } from "@/lib/logger"
import { telemetry } from "@/lib/telemetry/server"
import { sessionFromRequest } from "@/features/auth/server/context"
import { isKnownRelease } from "@/features/telemetry/server/store"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const refuse = (status: number, reason: TelemetryRejection) => fail(status, "Lote de telemetria recusado", reason.toUpperCase())

/**
 * POST /api/telemetry — lote de medições do navegador do dono. Fora do `withRoute` para o envio não gerar medição sobre
 * si mesmo; a resposta segue o contrato do SDK, sem o envelope `ApiResponse`.
 *
 * O middleware deixa passar sem sessão (`PUBLIC_ROUTES`): o acesso é decidido aqui, antes de ler o corpo, para a recusa
 * entrar no diagnóstico.
 */
export async function POST(req: NextRequest) {
    try {
        const session = await sessionFromRequest(req)
        const owner = session?.kind === "admin" ? `admin:${session.iat}` : null
        // Pedido anônimo de fora do app não é uma aba do Opex: recusado sem alterar o diagnóstico.
        if (!owner && !isSameOrigin(req)) return refuse(401, "unauthorized")
        const result = await telemetry.ingest(req, { session: owner, knownRelease: isKnownRelease })
        return "reply" in result ? Response.json(result.reply) : refuse(result.status, result.rejection)
    } catch (error) {
        logApiError({ route: "/api/telemetry", method: "POST", error })
        return fail(500, "Erro interno. Tente novamente.")
    }
}
