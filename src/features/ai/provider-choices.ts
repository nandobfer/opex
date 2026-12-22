/**
 * Lista compartilhada dos provedores de IA oferecidos nos seletores dos agentes e features (módulo PURO, tela e
 * servidor). Cada papel tem os provedores fixos permitidos e, depois deles, os provedores customizados OpenAI
 * compatible (`custom-<slug>`) que vierem na situação dos provedores (`useAiProviderStatuses`/`getAiProviderStatuses`).
 * Nenhuma tela monta lista fixa própria: provedor customizado novo aparece em todos os seletores de uma vez (OPE-250).
 * Os agentes que usam só o OpenCode (Desenvolvedor, Refinador, Revisor, Adversário, Maddox e Bootstrap) não usam esta lista.
 */

import { AI_PROVIDER_IDS, AI_TEXT_PROVIDER_IDS, isCustomAiProviderId, type AiProviderId, type AiProviderStatusDto } from "@nandobfer/integracoes/modules/integrations/ia/ai/providers"
import { OPEX_PROVIDER_IDS } from "@/features/opex-agent/constants"

/** Provedores de quem decide (Secretário): os do Agente Opex e o JEV (decisão tipada, sem gerar texto). */
export const DECISION_FIXED_PROVIDER_IDS = [...OPEX_PROVIDER_IDS, "jev"] as const

/**
 * Papéis de provedor:
 * - `text`: geram texto, inclusive o OpenCode (Arquiteto, digestor e redator do Mentor, provisionamento dos rotineiros);
 * - `apiText`: só inferência por API, que aceita as ferramentas do app (Agente Opex, motor Opex dos rotineiros, Secretário);
 * - `any`: todos, inclusive o JEV (decisor e Triador do Mentor);
 * - `decision`: os de `apiText` e o JEV (quem decide o assunto no Secretário, com modelo de texto ou de decisão).
 */
export type AiProviderRole = "text" | "apiText" | "any" | "decision"

const FIXED_BY_ROLE: Record<AiProviderRole, readonly AiProviderId[]> = {
    text: AI_TEXT_PROVIDER_IDS,
    apiText: OPEX_PROVIDER_IDS,
    any: AI_PROVIDER_IDS,
    decision: DECISION_FIXED_PROVIDER_IDS,
}

/** O provedor vale no papel: um dos fixos do papel ou um customizado. */
export function isProviderForRole(role: AiProviderRole, provider: string): provider is AiProviderId {
    return (FIXED_BY_ROLE[role] as readonly string[]).includes(provider) || isCustomAiProviderId(provider)
}

/** Fixos, na ordem dada, e depois os customizados da situação dos provedores, na ordem de criação. */
export function withCustomProviders(fixed: readonly AiProviderId[], statuses: readonly Pick<AiProviderStatusDto, "id">[]): AiProviderId[] {
    const custom = statuses.map((item) => item.id).filter((id) => isCustomAiProviderId(id) && !fixed.includes(id))
    return [...new Set([...fixed, ...custom])]
}

/** Provedores oferecidos no papel (`allowed` do `AiProviderTabs`). */
export const providerChoices = (role: AiProviderRole, statuses: readonly Pick<AiProviderStatusDto, "id">[]): AiProviderId[] => withCustomProviders(FIXED_BY_ROLE[role], statuses)
export const textProviderChoices = (statuses: readonly Pick<AiProviderStatusDto, "id">[]) => providerChoices("text", statuses)
export const apiTextProviderChoices = (statuses: readonly Pick<AiProviderStatusDto, "id">[]) => providerChoices("apiText", statuses)
export const anyProviderChoices = (statuses: readonly Pick<AiProviderStatusDto, "id">[]) => providerChoices("any", statuses)
export const decisionProviderChoices = (statuses: readonly Pick<AiProviderStatusDto, "id">[]) => providerChoices("decision", statuses)

/** Situação só dos provedores do papel (para as telas que passam a lista ao `ProviderModelCard`). */
export function statusesFor<T extends Pick<AiProviderStatusDto, "id">>(role: AiProviderRole, statuses: readonly T[]): T[] {
    return statuses.filter((item) => isProviderForRole(role, item.id))
}
