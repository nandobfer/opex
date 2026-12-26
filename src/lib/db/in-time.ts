/** Prazo de uma consulta simples. */
const LIMIT_MS = 2_000

/**
 * Espera uma consulta por no máximo `ms`. O prazo do banco (`maxTimeMS`) não cobre a espera por uma conexão do pool. A consulta
 * vencida não é cancelada: uma gravação ainda pode chegar ao banco depois.
 */
export async function inTime<T>(work: PromiseLike<T>, ms = LIMIT_MS): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const overdue = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("O banco demorou demais para responder")), ms)))
    try {
        return await Promise.race([work, overdue])
    } finally {
        clearTimeout(timer)
    }
}
