import type { PrognosticEngine } from "../constants"
import type { PrognosticLimits } from "../schemas"

/** Limites de uma análise. Tokens, passos e custo são conferidos entre os passos do modelo; a duração, por relógio. */

export interface Spent {
    steps: number
    tokens: number
}

const number = (value: number) => value.toLocaleString("pt-BR")
const dollars = (value: number) => `US$ ${value.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`

export const timeLimitMessage = ({ maxMinutes }: Pick<PrognosticLimits, "maxMinutes">) => `A análise passou do limite de ${maxMinutes} ${maxMinutes === 1 ? "minuto" : "minutos"}.`

/** Motivo para não começar outro passo; `null` = pode seguir. */
export function limitReached({ steps, tokens }: Spent, { maxSteps, maxTokens }: Pick<PrognosticLimits, "maxSteps" | "maxTokens">): string | null {
    if (tokens >= maxTokens) return `A análise chegou ao limite de ${number(maxTokens)} tokens.`
    if (steps >= maxSteps) return `A análise chegou ao limite de ${maxSteps} passos.`
    return null
}

/** O que o provedor acrescenta por conta própria: marcação das mensagens e instruções de ferramentas. */
const PROVIDER_OVERHEAD_TOKENS = 4_000

/** Teto de tokens de um texto, em qualquer idioma: um token nunca ocupa menos de um byte. */
export const tokenCeiling = (text: string) => new TextEncoder().encode(text).length + PROVIDER_OVERHEAD_TOKENS

/**
 * Teto financeiro obrigatório: o próximo passo só começa se o pior caso dele couber. `spentUsd` ou `worstUsd` nulos significam
 * preço desconhecido, e um teto que não dá para conferir não pode ser presumido como cumprido.
 */
export function costBlock(maxCostUsd: number | null, spentUsd: number | null, worstUsd: number | null): string | null {
    if (maxCostUsd === null) return null
    if (spentUsd === null || worstUsd === null) return `Não dá para garantir o teto de ${dollars(maxCostUsd)}: o preço deste modelo é desconhecido.`
    if (spentUsd + worstUsd <= maxCostUsd) return null
    return `O próximo passo poderia passar do teto de ${dollars(maxCostUsd)} (já usados ${dollars(spentUsd)}).`
}

/** Bloqueio antes do disparo: o teto só vale onde o Opex controla cada passo e conhece o preço. */
export function capUnsupported(engine: PrognosticEngine, maxCostUsd: number | null, pricingKnown: boolean): string | null {
    if (maxCostUsd === null) return null
    if (engine === "opencode") return "O OpenCode no host não permite garantir um teto em dólares. Remova o teto ou use o motor Opex."
    return pricingKnown ? null : "O preço deste modelo é desconhecido e o teto em dólares não pode ser garantido. Remova o teto ou escolha outro modelo."
}
