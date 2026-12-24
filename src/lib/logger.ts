import pino from "pino"

/** Logger estruturado do app. Nunca use `console.log` em código de produção. */
export const logger = pino({
    level: process.env.LOG_LEVEL || "info",
    base: {
        service: "opex",
    },
})

export interface LogBindings {
    userId?: string
    [key: string]: unknown
}

/** Logger filho com contexto (ex.: `userId`, `integrationId`). */
export function loggerFor(bindings: LogBindings) {
    const clean = Object.fromEntries(Object.entries(bindings).filter(([, value]) => value !== undefined))
    return logger.child(clean)
}

export interface ApiErrorLogContext {
    route: string
    method: string
    error: unknown
    userId?: string
    requestId?: string
    /** Referência da ocorrência na observabilidade. */
    ref?: string
}

export const logApiError = (context: ApiErrorLogContext) => {
    const err = context.error instanceof Error ? context.error : new Error("Erro desconhecido")
    const errorDetails = context.error instanceof Error ? undefined : context.error

    logger.error(
        {
            err,
            route: context.route,
            method: context.method,
            userId: context.userId,
            requestId: context.requestId,
            ref: context.ref,
            errorDetails,
        },
        "API error",
    )
}

/** Resposta lenta ou com falha tratada: a observabilidade guarda só a `ref`, e o contexto fica aqui. */
export const logApiOccurrence = (context: { ref: string; route: string; method: string; status: number; durationMs: number }) => {
    logger.warn(context, "API occurrence")
}
