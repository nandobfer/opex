import { listAiModels } from "@nandobfer/integracoes/modules/integrations/ia/ai/catalog"
import { confirmAiProviderConnection } from "@nandobfer/integracoes/modules/integrations/ia/ai/connection"
import { AiProviderError } from "@nandobfer/integracoes/modules/integrations/ia/ai/errors"
import { getAiProvider, type AiProviderId } from "@nandobfer/integracoes/modules/integrations/ia/ai/providers"
import { DomainError } from "@/lib/api/route"

export interface DecisionModelRef {
    provider: AiProviderId
    model: string
    /** Prefixo da mensagem (ex.: "Fallback 2: "). */
    label?: string
}

/**
 * Confere no catálogo de DECISÃO (OPE-268) os modelos pedidos, com uma consulta por provedor. Provedor desconectado só
 * recusa com a feature ligada (o mesmo da conferência dos modelos de texto, `assertCatalog`).
 */
export async function assertDecisionModels(enabled: boolean, wanted: readonly DecisionModelRef[]): Promise<void> {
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
            if (ids && !ids.includes(item.model)) throw new DomainError(400, `${item.label ?? ""}modelo de decisão ${item.model} não está disponível no ${getAiProvider(item.provider).name}`, "AI_MODEL_NOT_FOUND")
        }
    } catch (error) {
        if (error instanceof AiProviderError) throw new DomainError(502, error.message, "AI_PROVIDER_ERROR")
        throw error
    }
}
