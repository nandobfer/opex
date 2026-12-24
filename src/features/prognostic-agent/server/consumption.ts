import { getAiProvider, isAiProviderId } from "@nandobfer/integracoes/modules/integrations/ia/ai/providers"
import { getCommandCodeUsage } from "@nandobfer/integracoes/modules/integrations/ia/features/command-code-usage/server/usage"
import { getOpencodeGoUsage } from "@nandobfer/integracoes/modules/integrations/ia/features/opencode-quota/server/go-usage"
import { getOpencodeQuota } from "@/features/opencode-quota/server/service"
import { loggerFor } from "@/lib/logger"
import { ENGINE_LABELS } from "../constants"
import { capUnsupported } from "../logic/budget"
import { activeChoice, hostProviderOf, missingChoice } from "../logic/config"
import { accountsQuota, quotaOf, unknownQuota, type QuotaDto } from "../logic/quota"
import type { PrognosticSettings } from "../schemas"
import type { EngineStatusDto } from "../types"
import { loadPricer, pricingKnown } from "./costs"
import { extraUsageBlock, isSubscription } from "./extra-usage"
import { errorForLog } from "./log"

/** Origem do consumo, cota e preço da escolha atual: o que o dono vê antes de disparar e o que bloqueia o disparo. */

const log = loggerFor({ feature: "prognostic-agent" })

async function subscriptionQuota(provider: string): Promise<QuotaDto> {
    const usage = provider === "opencode-go" ? await getOpencodeGoUsage() : await getCommandCodeUsage()
    if (usage.state !== "ok") return unknownQuota(usage.message ?? "Não foi possível ler a cota agora.")
    return quotaOf(usage.meters.map(({ label, percent, resetsAt }) => ({ label, percentUsed: percent, resetsAt })), usage.limitReached)
}

async function hostQuota(provider: string | null): Promise<QuotaDto> {
    const { state, message, providers } = await getOpencodeQuota()
    if (state !== "ok") return unknownQuota(message ?? "Não foi possível ler a cota do OpenCode agora.")
    const found = providers.find(({ id }) => id === provider)
    return found ? accountsQuota(found.windows) : unknownQuota("O OpenCode não informa a cota deste provedor.")
}

async function safeQuota(read: () => Promise<QuotaDto>): Promise<QuotaDto> {
    try {
        return await read()
    } catch (error) {
        log.warn(errorForLog(error), "[prognostic] falha ao ler a cota")
        return unknownQuota("Não foi possível ler a cota agora.")
    }
}

export async function engineStatus(settings: PrognosticSettings): Promise<EngineStatusDto> {
    const { provider, model } = activeChoice(settings)
    const host = settings.engine === "opencode"
    const providerLabel = host ? (hostProviderOf(model) ?? ENGINE_LABELS.opencode) : provider && isAiProviderId(provider) ? getAiProvider(provider).name : "Provedor não escolhido"
    const origin = host ? `Conta de ${providerLabel} no OpenCode do host` : isSubscription(provider) ? `Assinatura ou chave de ${providerLabel}` : `Chave de API de ${providerLabel}`
    const missing = missingChoice(settings)
    if (missing) {
        return { ok: false, reason: missing, providerLabel, modelLabel: model || "Modelo não escolhido", limits: settings.limits, consumption: { origin, quota: unknownQuota("Escolha o modelo para ver a cota."), pricing: { known: false, message: "Escolha o modelo para ver o preço." } } }
    }
    const [quota, pricer, extraUsage] = await Promise.all([
        safeQuota(() => (host ? hostQuota(hostProviderOf(model)) : provider && isSubscription(provider) ? subscriptionQuota(provider) : Promise.resolve(unknownQuota("Este provedor cobra por uso e não informa cota.")))),
        host || !provider ? null : loadPricer(provider, model),
        extraUsageBlock(settings.engine, host ? hostProviderOf(model) : provider),
    ])
    const known = pricingKnown(pricer)
    const reason = quota.state === "exhausted" ? `${quota.message} Escolha outro modelo ou espere a renovação.` : (extraUsage ?? capUnsupported(settings.engine, settings.limits.maxCostUsd, known))
    return {
        ok: reason === null,
        reason,
        providerLabel,
        modelLabel: model,
        limits: settings.limits,
        consumption: { origin, quota, pricing: { known, message: host ? "O custo aparece como estimativa: o OpenCode no host não confirma a cobrança." : known ? "Preço de tabela conhecido." : "O preço deste modelo é desconhecido; o custo ficará como desconhecido." } },
    }
}
