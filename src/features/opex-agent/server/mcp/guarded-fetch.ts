import type { GuardedFetch } from "guarded-fetch"

/**
 * Fetch com DNS fixado (anti-SSRF) do OAuth dos MCPs (OPE-259). Desde a 2.0.95 a `@ai-sdk/mcp` exige, no Node, um
 * fetch próprio que valide os endereços resolvidos na conexão para a descoberta OAuth, o registro do cliente, a
 * troca do código e a renovação do token; o `guarded-fetch` (Vercel) faz isso sobre o `undici`. A revogação usa o
 * mesmo fetch.
 *
 * A origem do MCP cadastrado é confiável (configurada pelo dono, nunca vinda de resposta de servidor): um MCP com
 * OAuth na rede interna continua alcançável. Os demais endereços (servidor de autorização, token, registro e
 * revogação, que vêm dos metadados) passam pela checagem completa.
 */
const cache = new Map<string, GuardedFetch>()

export function originOf(url: string): string | null {
    try {
        return new URL(url).origin
    } catch {
        return null
    }
}

/** Um fetch por origem confiável (reaproveita os pools de conexão entre chamadas). */
export async function mcpGuardedFetch(trustedUrl?: string | null): Promise<GuardedFetch> {
    const origin = trustedUrl ? originOf(trustedUrl) : null
    const key = origin ?? ""
    const cached = cache.get(key)
    if (cached) return cached
    const { createGuardedFetch } = await import("guarded-fetch")
    const created = createGuardedFetch(origin ? { trustedOrigins: [origin] } : {})
    cache.set(key, created)
    return created
}
