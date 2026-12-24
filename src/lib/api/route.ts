import type { NextRequest } from "next/server"
import type { ZodType } from "zod"
import { logApiError, logApiOccurrence } from "@/lib/logger"
import { startApiMeasurement } from "@/lib/telemetry/metrics"
import { fail, validationError } from "./responses"

/**
 * Erro de regra de negócio com status HTTP (respondido como `ApiResponse` pelo `withRoute`). É a mesma
 * classe da central de integrações (`@nandobfer/integracoes`): erros lançados de um lado são
 * reconhecidos do outro.
 */
export { DomainError } from "@nandobfer/integracoes"
import { DomainError } from "@nandobfer/integracoes"

/** Parâmetros da rota: `string` (segmento dinâmico) ou `string[]` (rota catch-all, ex.: `[...path]`). */
export interface RouteArgs<P extends Record<string, string | string[]>> {
    req: NextRequest
    params: P
}

/**
 * Wrapper das rotas do app. O acesso é barrado pelo `middleware` (sessão de senha única);
 * `DomainError` vira a resposta padronizada; qualquer outro erro é logado e vira 500.
 */
export function withRoute<P extends Record<string, string | string[]> = Record<string, never>>(handler: (args: RouteArgs<P>) => Promise<Response>) {
    return async (req: NextRequest, context: { params: Promise<P> }) => {
        const measure = startApiMeasurement()
        let response: Response
        let failure: unknown
        try {
            const params = context?.params ? await context.params : ({} as P)
            response = await handler({ req, params })
        } catch (error) {
            if (error instanceof DomainError) response = fail(error.status, error.message, error.code, error.details)
            else {
                failure = error
                response = fail(500, "Erro interno. Tente novamente.")
            }
        }
        const route = req.nextUrl?.pathname ?? ""
        let ref: string | undefined
        measure?.(req.method, route, response.status, (id, durationMs) => {
            ref = id
            if (failure === undefined) logApiOccurrence({ ref, route, method: req.method, status: response.status, durationMs })
        })
        if (failure !== undefined) logApiError({ route, method: req.method, error: failure, ref })
        return response
    }
}

/** Lê e valida o corpo JSON com o schema Zod; devolve a resposta 400 pronta em caso de erro. */
export async function parseBody<T>(req: Request, schema: ZodType<T>): Promise<{ ok: true; data: T } | { ok: false; response: Response }> {
    let raw: unknown
    try {
        raw = await req.json()
    } catch {
        return { ok: false, response: fail(400, "Corpo da requisição inválido", "INVALID_JSON") }
    }
    const parsed = schema.safeParse(raw)
    if (!parsed.success) return { ok: false, response: validationError(parsed.error) }
    return { ok: true, data: parsed.data }
}
