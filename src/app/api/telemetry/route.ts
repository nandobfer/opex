import type { NextRequest } from "next/server"
import type { TelemetryRejection } from "@nandobfer/integracoes/telemetria/server"
import { fail } from "@/lib/api/responses"
import { logApiError } from "@/lib/logger"
import { telemetry } from "@/lib/telemetry/server"
import { expiredSessionFromRequest, sessionFromRequest } from "@/features/auth/server/context"
import type { SessionPayload } from "@/features/auth/session"
import { isKnownRelease, releaseAge } from "@/features/telemetry/server/store"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const refuse = (status: number, reason: TelemetryRejection) => fail(status, "Lote de telemetria recusado", reason.toUpperCase())

const ownerKey = (session: SessionPayload | null) => (session?.kind === "admin" ? `admin:${session.iat}` : null)

/**
 * POST /api/telemetry — lote de medições do navegador do dono. Fora do `withRoute` para o envio não gerar medição sobre
 * si mesmo; a resposta segue o contrato do SDK, sem o envelope `ApiResponse`.
 *
 * O middleware deixa passar sem sessão (`PUBLIC_ROUTES`): o acesso é decidido aqui, antes de ler o corpo. A recusa só entra no
 * diagnóstico com o cookie vencido do dono, assinado pelo Opex: um pedido anônimo não altera nada.
 */
export async function POST(req: NextRequest) {
    try {
        const session = ownerKey(await sessionFromRequest(req))
        const previousSession = session ? null : ownerKey(await expiredSessionFromRequest(req))
        const result = await telemetry.ingest(req, { session, previousSession, knownRelease: isKnownRelease, releaseAge })
        return "reply" in result ? Response.json(result.reply) : refuse(result.status, result.rejection)
    } catch (error) {
        logApiError({ route: "/api/telemetry", method: "POST", error })
        return fail(500, "Erro interno. Tente novamente.")
    }
}
