import type { ConfigSource } from "../constants"
import type { PrognosticSettings } from "../schemas"

/** Escolha de motor e modelo: qual configuração vale e o que falta nela. */

/** A da análise vence a do épico, que vence a do agente. Cada nível é completo: não há mistura de campos. */
export function resolveSettings(agent: PrognosticSettings, epic: PrognosticSettings | null, run: PrognosticSettings | null | undefined): { source: ConfigSource; settings: PrognosticSettings } {
    if (run) return { source: "run", settings: run }
    if (epic) return { source: "epic", settings: epic }
    return { source: "agent", settings: agent }
}

export interface ActiveChoice {
    /** Provedor da API (`opex`); `null` no host, onde o modelo já traz o provedor. */
    provider: string | null
    model: string
    variant: string | null
}

export const activeChoice = ({ engine, opex, opencode }: PrognosticSettings): ActiveChoice => (engine === "opex" ? { ...opex } : { provider: null, ...opencode })

export function missingChoice(settings: PrognosticSettings): string | null {
    const { provider, model } = activeChoice(settings)
    if (settings.engine === "opex" && !provider) return "Escolha o provedor e o modelo do agente."
    return model ? null : "Escolha o modelo do agente."
}

/** Troca de modelo: a variante só continua se o modelo novo também a tiver. */
export const compatibleVariant = (variant: string | null, available: readonly string[]) => (variant !== null && available.includes(variant) ? variant : null)

/** Provedor de um modelo do OpenCode (`provedor/modelo`). */
export const hostProviderOf = (model: string) => (model.includes("/") ? model.slice(0, model.indexOf("/")) : null)
