/**
 * Referência `provedor/modelo` dos fallbacks de vários provedores (Agente Sentinela, OPE-246). Módulo puro, usado
 * pelo schema, pela execução e pelo `ProviderFallbackModelsField`.
 */

/** Separa `provedor/modelo` no PRIMEIRO `/` (ids do Vercel AI Gateway têm `/` depois do provedor). */
export function splitModelRef(id: string): { provider: string; model: string } | null {
    const at = id.indexOf("/")
    if (at <= 0 || at === id.length - 1) return null
    return { provider: id.slice(0, at), model: id.slice(at + 1) }
}

/** Junta provedor e modelo no formato gravado (`provedor/modelo`). */
export function joinModelRef(provider: string, model: string): string {
    return `${provider}/${model}`
}
