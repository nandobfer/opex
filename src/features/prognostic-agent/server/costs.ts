import { AiConsumption } from "@nandobfer/integracoes/modules/integrations/ia/models/AiConsumption"
import { totalInputOf } from "@nandobfer/integracoes/modules/integrations/ia/ai/pricing/compute"
import { createStepPricer, type StepPricer } from "@nandobfer/integracoes/modules/integrations/ia/ai/pricing/server"
import type { ListCost, TokenBreakdown } from "@nandobfer/integracoes/modules/integrations/ia/ai/pricing/types"
import type { AiBilling } from "@nandobfer/integracoes/modules/integrations/ia/ai/provider-cost"
import { stepEffectiveCost, sumStepCosts, type CostStepInput } from "@nandobfer/integracoes/modules/integrations/ia/features/ai-billing/effective"
import { loggerFor } from "@/lib/logger"
import { MAX_OUTPUT_TOKENS, MAX_REASONING_OUTPUT_TOKENS, PROGNOSTIC_ORIGIN } from "../constants"
import type { RunCostDto } from "../types"
import { errorForLog } from "./log"

/** Preço e custo de uma análise no motor Opex. Sem preço conhecido o valor fica desconhecido; nunca vira zero. */

const log = loggerFor({ feature: "prognostic-agent" })

export async function loadPricer(provider: string, model: string, signal?: AbortSignal): Promise<StepPricer | null> {
    try {
        return await createStepPricer({ provider, model, signal })
    } catch (error) {
        signal?.throwIfAborted()
        log.warn({ ...errorForLog(error), provider, model }, "[prognostic] tabela de preços indisponível")
        return null
    }
}

const tokens = (input: number, output: number): TokenBreakdown => ({ input, noCache: input, cacheRead: 0, cacheWrite: 0, output, reasoning: 0 })

/**
 * Maior resposta de um passo. Com raciocínio ligado, a SDK da Anthropic (usada também por outros provedores) soma o raciocínio
 * ao limite de saída, até o máximo do modelo.
 */
export const maxOutput = (variant: string | null) => (variant ? MAX_REASONING_OUTPUT_TOKENS : MAX_OUTPUT_TOKENS)

/** Pior caso de um passo: toda a entrada sem cache, ou gravada no cache quando isso custa mais, e a resposta no tamanho máximo. */
export function worstStepUsd(pricer: StepPricer | null, inputTokens: number, variant: string | null, at = new Date()): number | null {
    if (!pricer) return null
    const output = maxOutput(variant)
    const plain = pricer.price(tokens(inputTokens, output), at, null).usd
    if (plain === null) return null
    const cached = pricer.price({ ...tokens(inputTokens, output), noCache: 0, cacheWrite: inputTokens }, at, null).usd
    return Math.max(plain, cached ?? plain)
}

export const pricingKnown = (pricer: StepPricer | null) => worstStepUsd(pricer, 1_000, null) !== null
export { totalInputOf }

interface StepRow {
    _id: unknown
    createdAt: Date
    provider: string
    model: string
    apiKeyId?: string | null
    costUsd: number | null
    billing?: AiBilling | null
    listCost?: ListCost | null
}

/** Custo gravado pelos passos desta análise, com o efetivo derivado do plano da chave que respondeu. */
export async function opexRunCost(runId: string): Promise<RunCostDto> {
    const rows = await AiConsumption.find({ origin: PROGNOSTIC_ORIGIN, subject: runId }).lean<StepRow[]>()
    if (rows.length === 0) return { tableUsd: null, effectiveUsd: null, estimatedUsd: null, note: "Nenhum passo com consumo registrado." }
    const steps = rows.map(
        (row): CostStepInput => ({
            id: String(row._id),
            at: new Date(row.createdAt),
            provider: row.provider,
            model: row.model,
            apiKeyId: row.apiKeyId ?? null,
            listUsd: row.listCost?.usd ?? null,
            estimated: row.listCost?.estimated ?? false,
            allowanceUsd: row.billing?.allowanceUsd ?? null,
            extraUsd: row.billing ? Math.max(0, (row.costUsd ?? 0) - (row.billing.allowanceUsd ?? 0)) : null,
        }),
    )
    const { buildBillingLookup } = await import("@nandobfer/integracoes/modules/integrations/ia/features/ai-billing/server/billing-context")
    const lookup = await buildBillingLookup(steps)
    const totals = sumStepCosts(steps.map((step) => stepEffectiveCost(step, lookup)))
    const complete = steps.every(({ listUsd }) => listUsd !== null)
    return {
        tableUsd: complete ? totals.listUsd : null,
        effectiveUsd: totals.partial ? null : totals.effectiveUsd,
        estimatedUsd: null,
        note: totals.notices[0] ?? (complete ? null : "O preço deste modelo é desconhecido."),
    }
}

export const hostRunCost = (reportedUsd: number): RunCostDto => ({
    tableUsd: null,
    effectiveUsd: null,
    estimatedUsd: reportedUsd > 0 ? reportedUsd : null,
    note: "O OpenCode no host não confirma o que foi cobrado.",
})
