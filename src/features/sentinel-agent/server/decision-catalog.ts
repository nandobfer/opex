import type { AiProviderId } from "@nandobfer/integracoes/modules/integrations/ia/ai/providers"
import { assertDecisionModels, type DecisionModelRef } from "@/features/ai/server/decision-catalog"
import { modalityOf, splitModelRef, type SentinelExecutionSettings } from "../schemas"

/**
 * Confere no catálogo de DECISÃO (OPE-268) os modelos de decisão de quem dá a nota: o principal e cada fallback, com a
 * posição do item na mensagem ("Fallback 2: …"). Os de texto continuam pela conferência comum (`assertCatalog`).
 */
export async function assertScorerDecisionCatalog(enabled: boolean, scorer: SentinelExecutionSettings["scorer"]): Promise<void> {
    const wanted: DecisionModelRef[] = []
    if (scorer.provider && scorer.model && modalityOf(scorer.provider, scorer.modality) === "decision") wanted.push({ provider: scorer.provider as AiProviderId, model: scorer.model })
    for (const [index, item] of (scorer.fallbacks ?? []).entries()) {
        const ref = splitModelRef(item.model)
        if (ref && modalityOf(ref.provider, item.modality) === "decision") wanted.push({ provider: ref.provider as AiProviderId, model: ref.model, label: `Fallback ${index + 1}: ` })
    }
    await assertDecisionModels(enabled, wanted)
}
