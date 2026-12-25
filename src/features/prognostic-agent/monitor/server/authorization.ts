import { createHash, createHmac } from "node:crypto"
import { getAiProvider, isAiProviderId } from "@nandobfer/integracoes/modules/integrations/ia/ai/providers"
import { billingSummary } from "@nandobfer/integracoes/modules/integrations/ia/features/ai-billing/schemas"
import { loggerFor } from "@/lib/logger"
import { ENGINE_LABELS } from "../../constants"
import { activeChoice, hostProviderOf, missingChoice } from "../../logic/config"
import type { PrognosticSettings } from "../../schemas"
import { errorForLog } from "../../server/log"
import { HOST_WARNING, identityText, kindOf, type BillingAccount, type BillingIdentity } from "../logic/billing"
import type { BillingDto } from "../types"

/** Origem da cobrança que a próxima análise usaria. Segredos entram só como resumo irreversível e nunca saem deste módulo. */

const log = loggerFor({ feature: "prognostic-agent" })

/** Com a chave do servidor, o resumo não serve para testar segredos por tentativa. */
const digest = (secret: string) => createHmac("sha256", process.env.INTEGRATIONS_ENCRYPTION_KEY ?? "opex").update(secret).digest("hex")

async function apiAccounts(provider: string): Promise<BillingAccount[]> {
    if (!isAiProviderId(provider)) return []
    const [{ getAiProviderKeyPool }, { keyRingProvider, listAiApiKeys }] = await Promise.all([
        import("@nandobfer/integracoes/modules/integrations/ia/ai/api-keys"),
        import("@nandobfer/integracoes/modules/integrations/ia/features/ai/server/api-keys"),
    ])
    const [pool, keys] = await Promise.all([getAiProviderKeyPool(getAiProvider(provider).integrationId), listAiApiKeys(keyRingProvider(provider))])
    const plans = new Map(keys.map(({ id, billing }) => [id, billing]))
    return pool.map(({ id, name, apiKey }) => {
        const billing = plans.get(id) ?? { mode: "usage" as const }
        return { id, name, plan: billingSummary(billing), kind: billing.mode, secret: digest(apiKey) }
    })
}

async function hostAccounts(provider: string | null): Promise<{ label: string; accounts: BillingAccount[] }> {
    const { listAuthProviders } = await import("@/features/opencode-accounts/server/service")
    const found = (await listAuthProviders()).find(({ id, providers }) => provider !== null && (id === provider || providers.includes(provider)))
    // Sem a rotação só a conta ativa aparece: uma falha de leitura pareceria troca de contas.
    if (found?.rotation?.failed) throw new Error("A rotação das contas do OpenCode não pôde ser lida")
    const accounts = (found?.accounts ?? [])
        .filter(({ active, inRotation }) => active || inRotation)
        .map(({ id, label, method }): BillingAccount => ({ id, name: label, plan: method === "key" ? "Chave de API" : "Conta conectada", kind: "host", secret: null }))
    const variables = (found?.envConnections ?? []).map(({ name }): BillingAccount => ({ id: `env:${name}`, name, plan: "Variável de ambiente", kind: "host", secret: null }))
    return { label: found?.name ?? provider ?? ENGINE_LABELS.opencode, accounts: [...accounts, ...variables] }
}

/** `null` = o motor não está configurado ou a origem não pôde ser lida: nada pode ser autorizado nem cobrado. */
export async function readBilling(settings: PrognosticSettings): Promise<BillingDto | null> {
    if (missingChoice(settings)) return null
    const { provider, model } = activeChoice(settings)
    try {
        const host = settings.engine === "opencode"
        const source = host ? await hostAccounts(hostProviderOf(model)) : { label: provider && isAiProviderId(provider) ? getAiProvider(provider).name : (provider ?? ""), accounts: await apiAccounts(provider ?? "") }
        if (source.accounts.length === 0) return null
        const identity: BillingIdentity = { engine: settings.engine, provider: (host ? hostProviderOf(model) : provider) ?? "", accounts: source.accounts }
        return {
            fingerprint: createHash("sha256").update(identityText(identity)).digest("hex"),
            engine: settings.engine,
            providerLabel: source.label,
            kind: kindOf(source.accounts),
            accounts: source.accounts.map(({ name, plan }) => ({ name, plan })),
            warning: host ? HOST_WARNING : null,
        }
    } catch (error) {
        log.warn(errorForLog(error), "[prognostic] falha ao ler a origem da cobrança")
        return null
    }
}
