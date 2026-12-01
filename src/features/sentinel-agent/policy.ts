import type { CentralSentinel, SentinelPolicy, SentinelSettings } from "./schemas"

/**
 * Política efetiva do Sentinela numa central (D6, 01/12/2026): o padrão global da aba "Sentinela" de
 * `/integracoes/ia` ou a personalização da aba "Sentinela" da central — o mesmo desenho de `resolveCentralCi`.
 */
export function resolveCentralSentinel(settings: Pick<SentinelSettings, "defaults">, central: CentralSentinel | null | undefined): SentinelPolicy {
    if (!central || central.inherit) return settings.defaults
    const { inherit, ...own } = central
    void inherit
    return own
}

/** O Sentinela age nesta central? Agente ativo e a política efetiva ligada. */
export function sentinelActive(settings: Pick<SentinelSettings, "enabled" | "defaults">, central: CentralSentinel | null | undefined): boolean {
    return settings.enabled && resolveCentralSentinel(settings, central).enabled
}
