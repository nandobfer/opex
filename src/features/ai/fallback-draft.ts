import type { AiProviderId, AiProviderStatusDto } from "@nandobfer/integracoes/modules/integrations/ia/ai/providers"
import type { ModelChoice } from "@nandobfer/integracoes/modules/integrations/ia/features/ai/model-fallbacks"

/**
 * Ordem das abas de provedor no rascunho de fallback (OPE-246): os conectados primeiro, mantendo a ordem entre eles.
 * Sem provedor escolhido, só a primeira aba entra na ordem de tabulação; com ela desconectada (desabilitada), o
 * teclado não alcançaria nenhum provedor.
 */
export function connectedProvidersFirst(allowed: readonly AiProviderId[], providers: readonly AiProviderStatusDto[]): AiProviderId[] {
    const connected = (id: AiProviderId) => providers.some((provider) => provider.id === id && provider.connected)
    return [...allowed.filter(connected), ...allowed.filter((id) => !connected(id))]
}

/** Provedor que pode ser marcado nas abas do rascunho: permitido na parte e conectado. */
export function isSelectableProvider(provider: string, allowed: readonly AiProviderId[], providers: readonly AiProviderStatusDto[]): boolean {
    return allowed.includes(provider as AiProviderId) && providers.some((item) => item.id === provider && item.connected)
}

/** Lista com a escolha do rascunho aplicada: no fim (adicionar) ou na mesma posição (trocar). */
export function applyFallbackChoice(list: readonly ModelChoice[], choice: ModelChoice, index: number | null): { list: ModelChoice[]; position: number } {
    if (index === null || index < 0 || index >= list.length) return { list: [...list, choice], position: list.length }
    return { list: list.map((item, position) => (position === index ? choice : item)), position: index }
}
