import { listAiModels } from "@nandobfer/integracoes/modules/integrations/ia/ai/catalog"
import { confirmAiProviderConnection } from "@nandobfer/integracoes/modules/integrations/ia/ai/connection"
import { AiProviderError } from "@nandobfer/integracoes/modules/integrations/ia/ai/errors"
import { getAiProvider, type AiProviderId } from "@nandobfer/integracoes/modules/integrations/ia/ai/providers"
import { DomainError } from "@/lib/api/route"
import { modalityOf, splitModelRef, type SentinelExecutionSettings } from "../schemas"

/**
 * Confere no catálogo de DECISÃO (OPE-268) os modelos de decisão de quem dá a nota: o principal e cada fallback, com a
 * posição do item na mensagem ("Fallback 2: …"). Provedor desconectado só recusa com o Sentinela ligado (o mesmo da
 * conferência dos modelos de texto). Os de texto continuam pela conferência comum (`assertCatalog`).
 */
export async function assertScorerDecisionCatalog(enabled: boolean, scorer: SentinelExecutionSettings["scorer"]): Promise<void> {
    const wanted: { provider: AiProviderId; model: string; label: string }[] = []
    if (scorer.provider && scorer.model && modalityOf(scorer.provider, scorer.modality) === "decision") wanted.push({ provider: scorer.provider as AiProviderId, model: scorer.model, label: "" })
    for (const [index, item] of (scorer.fallbacks ?? []).entries()) {
        const ref = splitModelRef(item.model)
        if (ref && modalityOf(ref.provider, item.modality) === "decision") wanted.push({ provider: ref.provider as AiProviderId, model: ref.model, label: `Fallback ${index + 1}: ` })
    }
    const lists = new Map<AiProviderId, Promise<string[] | null>>()
    const idsOf = (provider: AiProviderId) => {
        let list = lists.get(provider)
        if (!list) {
            list = (async () => {
                const status = await confirmAiProviderConnection(provider)
                if (!status.connected) {
                    if (enabled) throw new DomainError(409, `${getAiProvider(provider).name} não está conectado${status.detail ? ` (${status.detail})` : ""}: teste a conexão antes de ativar a feature`, "AI_PROVIDER_DISCONNECTED")
                    return null
                }
                return (await listAiModels(provider, { kind: "decision" })).map((model) => model.id)
            })()
            lists.set(provider, list)
        }
        return list
    }
    try {
        for (const item of wanted) {
            const ids = await idsOf(item.provider)
            if (ids && !ids.includes(item.model)) throw new DomainError(400, `${item.label}modelo de decisão ${item.model} não está disponível no ${getAiProvider(item.provider).name}`, "AI_MODEL_NOT_FOUND")
        }
    } catch (error) {
        if (error instanceof AiProviderError) throw new DomainError(502, error.message, "AI_PROVIDER_ERROR")
        throw error
    }
}
