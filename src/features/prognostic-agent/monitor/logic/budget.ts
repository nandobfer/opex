import type { PrognosticLimits } from "../../schemas"
import type { RunCostDto, UsageDto } from "../../types"

/** Orçamento mensal do acompanhamento. O pior caso da análise é reservado antes dela, e custo desconhecido nunca vale zero. */

/** O mês do orçamento é o de São Paulo, sem horário de verão. */
const OFFSET_MS = 3 * 3_600_000

export function monthStart(now: number, ahead = 0): number {
    const local = new Date(now - OFFSET_MS)
    return Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + ahead, 1) + OFFSET_MS
}

export interface RunSpend {
    usage: Pick<UsageDto, "totalTokens">
    cost: RunCostDto
    calls: { started: number; settled: number }
    limits: Pick<PrognosticLimits, "maxTokens" | "maxCostUsd">
    active: boolean
}

export interface Spend {
    tokens: number
    /** `null` = há custo que não dá para conferir. */
    usd: number | null
}

/** Uma análise em andamento ou com chamada sem consumo informado conta pelo teto. */
export function spendOf(runs: readonly RunSpend[]): Spend {
    return runs.reduce<Spend>(
        (sum, { usage, cost, calls, limits, active }) => {
            const open = active || calls.started > calls.settled
            const known = cost.effectiveUsd ?? cost.tableUsd ?? cost.estimatedUsd
            const usd = open ? limits.maxCostUsd : calls.started === 0 ? 0 : (known ?? limits.maxCostUsd)
            return { tokens: sum.tokens + (open ? Math.max(limits.maxTokens, usage.totalTokens) : usage.totalTokens), usd: sum.usd === null || usd === null ? null : sum.usd + usd }
        },
        { tokens: 0, usd: 0 },
    )
}

const number = (value: number) => value.toLocaleString("pt-BR")
const dollars = (value: number) => `US$ ${value.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export interface BudgetInput {
    monthlyTokens: number
    monthlyUsd: number | null
    limits: Pick<PrognosticLimits, "maxTokens" | "maxCostUsd">
    /** A origem cobra por uso: sem os dois valores em dólares não há como garantir o orçamento. */
    usdRequired: boolean
}

/** O que impede ativar: nenhuma análise caberia nesse orçamento. */
export function budgetProblem({ monthlyTokens, monthlyUsd, limits, usdRequired }: BudgetInput): string | null {
    if (monthlyTokens < limits.maxTokens) return `O orçamento do mês precisa cobrir ao menos uma análise, que pode usar até ${number(limits.maxTokens)} tokens.`
    if (usdRequired && monthlyUsd === null) return "Informe o orçamento mensal em dólares: esta origem cobra por uso."
    if (usdRequired && limits.maxCostUsd === null) return "Defina o teto em dólares por análise na configuração do agente ou do épico: sem ele não dá para garantir o orçamento do mês."
    if (monthlyUsd !== null && limits.maxCostUsd !== null && monthlyUsd < limits.maxCostUsd) return `O orçamento do mês precisa cobrir ao menos uma análise, que pode custar até ${dollars(limits.maxCostUsd)}.`
    return null
}

/** Motivo para esperar o próximo mês; `null` = o pior caso da análise cabe no que resta. */
export function budgetWait({ monthlyTokens, monthlyUsd, limits }: BudgetInput, spent: Spend): string | null {
    if (spent.tokens + limits.maxTokens > monthlyTokens) return `Restam ${number(Math.max(0, monthlyTokens - spent.tokens))} tokens no mês e a análise pode usar até ${number(limits.maxTokens)}.`
    if (monthlyUsd === null) return null
    if (spent.usd === null) return "Uma análise deste mês ficou com custo desconhecido: não dá para garantir o orçamento em dólares."
    if (spent.usd + (limits.maxCostUsd ?? 0) > monthlyUsd || spent.usd >= monthlyUsd) return `Já foram usados ${dollars(spent.usd)} dos ${dollars(monthlyUsd)} do mês.`
    return null
}
