/** Status que podem passar sozinhos: tempo esgotado, conflito, cedo demais e limite de uso. */
const TRANSIENT_CLIENT_STATUS: ReadonlySet<number> = new Set([408, 409, 425, 429])

/** Recusa que se repete igual a cada tentativa (4xx, fora os passageiros). */
export function isPermanentHttpStatus(status: unknown): boolean {
    return typeof status === "number" && status >= 400 && status < 500 && !TRANSIENT_CLIENT_STATUS.has(status)
}
