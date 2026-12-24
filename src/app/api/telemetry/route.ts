import type { NextRequest } from "next/server"
import { fail } from "@/lib/api/responses"
import { logApiError } from "@/lib/logger"
import { telemetry } from "@/lib/telemetry/server"
import { sessionFromRequest } from "@/features/auth/server/context"
import { isKnownRelease } from "@/features/telemetry/server/store"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * POST /api/telemetry — lote de medições do navegador do dono. Fora do `withRoute` para o envio não gerar medição sobre
 * si mesmo; a resposta segue o contrato do SDK, sem o envelope `ApiResponse`.
 */
export async function POST(req: NextRequest) {
    try {
        const session = await sessionFromRequest(req)
        const result = await telemetry.ingest(req, { session: session?.kind === "admin" ? `admin:${session.iat}` : null, knownRelease: isKnownRelease })
        if ("reply" in result) return Response.json(result.reply)
        return fail(result.status, "Lote de telemetria recusado", result.rejection.toUpperCase())
    } catch (error) {
        logApiError({ route: "/api/telemetry", method: "POST", error })
        return fail(500, "Erro interno. Tente novamente.")
    }
}
