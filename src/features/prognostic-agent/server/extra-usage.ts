import type { SubscriptionExtraUsage } from "@nandobfer/integracoes/modules/integrations/ia/features/ai/extra-usage"
import type { GoStepRequest, GoStepRoom } from "@nandobfer/integracoes/modules/integrations/ia/features/opencode-quota/server/go-step-room"
import { loggerFor } from "@/lib/logger"
import type { PrognosticEngine } from "../constants"
import { errorForLog } from "./log"

/** Assinaturas nunca gastam além da cota: sem garantia de que a chamada cabe nela, nada é enviado ao modelo. */

const log = loggerFor({ feature: "prognostic-agent" })
const GO = "opencode-go"
const NAMES: Record<string, string> = { [GO]: "OpenCode Go", "command-code": "Command Code" }

/** No OpenCode do host o Command Code também aparece sem o hífen. */
const nameOf = (provider: string | null) => (provider ? NAMES[provider === "commandcode" ? "command-code" : provider] : undefined)

export const isSubscription = (provider: string | null) => nameOf(provider) !== undefined

const balanceOn = (keys: string) => `O OpenCode Go está com "Use balance" ligado (${keys}) e cobraria à parte quando a cota acabasse. Desligue a opção no OpenCode ou escolha outro modelo.`
const UNCONFIRMED = "Não foi possível confirmar que o OpenCode Go está sem cobrança além da cota. Tente de novo em instantes ou escolha outro modelo."

/** O que nenhuma leitura resolve; `null` = pode ser conferido. */
function neverSafe(engine: PrognosticEngine, provider: string | null): string | null {
    const name = nameOf(provider)
    if (!name) return null
    // A conta usada no host é dele: o Opex não tem como conferir a cobrança dela.
    if (engine === "opencode") return `No OpenCode do host não dá para garantir que o ${name} não cobre além da cota. Use o motor Opex ou escolha outro modelo.`
    if (provider === GO) return null
    // A API da conta não mostra a recarga automática nem quanto uma chamada desconta da cota.
    return `O ${name} não informa a recarga automática de créditos, então não dá para garantir que a análise não cobre além da cota. Escolha outro modelo.`
}

/** Motivo para nem começar a análise; `null` = pode seguir. A garantia vem de `reserveStep`, antes de cada chamada. */
export async function extraUsageBlock(engine: PrognosticEngine, provider: string | null): Promise<string | null> {
    const never = neverSafe(engine, provider)
    if (never || provider !== GO) return never
    let usage: SubscriptionExtraUsage
    try {
        usage = await (await import("@nandobfer/integracoes/modules/integrations/ia/features/opencode-quota/server/go-usage")).getOpencodeGoExtraUsage()
    } catch (error) {
        log.warn({ ...errorForLog(error), provider }, "[prognostic] falha ao conferir a cobrança além da cota")
        return UNCONFIRMED
    }
    if (usage.state === "on") return balanceOn(usage.keys.join(", "))
    return usage.state === "off" ? null : UNCONFIRMED
}

/**
 * Confere a próxima chamada do motor Opex. No OpenCode Go a conta da própria chave é lida na hora, sem cópia, e o pior caso
 * precisa caber no que resta da cota: mesmo que "Use balance" seja ligado logo depois, a chamada não chega a gastar saldo.
 * Devolve a chave e a credencial conferidas, as únicas que podem fazer a chamada: segredo trocado no mesmo cadastro é outra conta.
 */
export async function reserveStep(provider: string, request: GoStepRequest): Promise<{ reason: string } | { reason: null; apiKeyId: string | null; credential: string | null }> {
    const never = neverSafe("opex", provider)
    if (never) return { reason: never }
    if (provider !== GO) return { reason: null, apiKeyId: null, credential: null }
    let room: GoStepRoom
    try {
        room = await (await import("@nandobfer/integracoes/modules/integrations/ia/features/opencode-quota/server/go-step-room")).checkOpencodeGoStep(request)
    } catch (error) {
        request.signal?.throwIfAborted()
        log.warn({ ...errorForLog(error), provider }, "[prognostic] falha ao conferir o espaço na cota")
        return { reason: UNCONFIRMED }
    }
    if (room.state === "ok") return { reason: null, apiKeyId: room.apiKeyId, credential: room.credential }
    if (room.state === "balance-on") return { reason: balanceOn(room.keyName ?? "chave em uso") }
    if (room.state === "changed") return { reason: `O segredo da chave ${room.keyName ?? "em uso"} do OpenCode Go foi trocado durante a análise, então ela parou antes da próxima chamada. Inicie uma nova análise para usar a chave atual.` }
    if (room.state === "no-room") return { reason: "O próximo passo poderia passar do que resta da cota do OpenCode Go. Espere a renovação ou escolha outro modelo." }
    return { reason: UNCONFIRMED }
}
