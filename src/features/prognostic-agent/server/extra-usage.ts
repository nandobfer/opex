import type { SubscriptionExtraUsage } from "@nandobfer/integracoes/modules/integrations/ia/features/ai/extra-usage"
import { loggerFor } from "@/lib/logger"
import type { PrognosticEngine } from "../constants"
import { errorForLog } from "./log"

/** Assinaturas nunca gastam além da cota: sem prova de que a cobrança à parte está desligada, nada é enviado ao modelo. */

const log = loggerFor({ feature: "prognostic-agent" })

interface Subscription {
    name: string
    read: () => Promise<SubscriptionExtraUsage>
    /** Motivo quando a cobrança está ligada. */
    enabled: (keys: string) => string
}

const SUBSCRIPTIONS: Record<string, Subscription> = {
    "opencode-go": {
        name: "OpenCode Go",
        read: async () => (await import("@nandobfer/integracoes/modules/integrations/ia/features/opencode-quota/server/go-usage")).getOpencodeGoExtraUsage(),
        enabled: (keys) => `O OpenCode Go está com "Use balance" ligado (${keys}) e cobraria à parte quando a cota acabasse. Desligue a opção no OpenCode ou escolha outro modelo.`,
    },
    "command-code": {
        name: "Command Code",
        read: async () => (await import("@nandobfer/integracoes/modules/integrations/ia/features/command-code-usage/server/usage")).getCommandCodeExtraUsage(),
        enabled: (keys) => `A conta do Command Code tem créditos comprados (${keys}), que seriam gastos quando a cota acabasse. Escolha outro modelo.`,
    },
}
/** No OpenCode do host o Command Code também aparece sem o hífen. */
const subscriptionOf = (provider: string | null) => (provider ? SUBSCRIPTIONS[provider === "commandcode" ? "command-code" : provider] : undefined)

export const isSubscription = (provider: string | null) => subscriptionOf(provider) !== undefined

/** Motivo para não enviar nada ao provedor; `null` = pode seguir. */
export async function extraUsageBlock(engine: PrognosticEngine, provider: string | null): Promise<string | null> {
    const subscription = subscriptionOf(provider)
    if (!subscription) return null
    // A conta usada no host é dele: o Opex não tem como conferir a cobrança dela.
    if (engine === "opencode") return `No OpenCode do host não dá para garantir que o ${subscription.name} não cobre além da cota. Use o motor Opex ou escolha outro modelo.`
    let usage: SubscriptionExtraUsage
    try {
        usage = await subscription.read()
    } catch (error) {
        log.warn({ ...errorForLog(error), provider }, "[prognostic] falha ao conferir a cobrança além da cota")
        usage = { state: "unknown", keys: [] }
    }
    if (usage.state === "off") return null
    if (usage.state === "on") return subscription.enabled(usage.keys.join(", "))
    return `Não foi possível confirmar que o ${subscription.name} está sem cobrança além da cota. Tente de novo em instantes ou escolha outro modelo.`
}
