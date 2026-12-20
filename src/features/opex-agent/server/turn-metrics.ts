import { createHash } from "node:crypto"
import { tokensFromUsage, type SdkStepUsage } from "@nandobfer/integracoes/modules/integrations/ia/ai/pricing/usage"
import type { OpexStepStats, OpexTurnToolStats } from "@/lib/db/models/Opex"

/**
 * Métricas do turno das ferramentas sob demanda e do cache de prompt (OPE-267, D10) e o estado do prompt entre os
 * turnos (D9f). Só números e hashes: nada do conteúdo do prompt sai daqui.
 */

export interface PromptState {
    instructions: string
    memories: string
    catalog: string
    tools: string
}

const hash = (value: string) => createHash("sha256").update(value).digest("hex").slice(0, 16)

export function promptStateOf(parts: { instructions: string; memories: string; catalog: string; tools: readonly string[] }): PromptState {
    return { instructions: hash(parts.instructions), memories: hash(parts.memories), catalog: hash(parts.catalog), tools: hash(parts.tools.join("\n")) }
}

const REASONS: Record<keyof PromptState, string> = { instructions: "instrucoes", memories: "memorias", catalog: "catalogo", tools: "ferramentas" }

/** O que mudou desde o turno anterior; sem estado anterior (1º turno), nada conta como mudança. */
export function promptChanges(previous: PromptState | null | undefined, next: PromptState): { ferramentasMudaram: boolean; instrucoesMudaram: boolean; motivosMudanca: string[] } {
    if (!previous) return { ferramentasMudaram: false, instrucoesMudaram: false, motivosMudanca: [] }
    const reasons = (Object.keys(REASONS) as (keyof PromptState)[]).filter((key) => previous[key] !== next[key]).map((key) => REASONS[key])
    return { ferramentasMudaram: previous.tools !== next.tools, instrucoesMudaram: previous.instructions !== next.instructions, motivosMudanca: reasons }
}

export interface StepRecorder {
    start(): void
    chunk(): void
    text(): void
    finish(usage: SdkStepUsage | null | undefined): void
    steps(): OpexStepStats[]
}

/** Uma etapa por `start-step`/`finish-step`: primeiro trecho, primeiro texto, duração e tokens. */
export function createStepRecorder(now: () => number = Date.now): StepRecorder {
    const steps: OpexStepStats[] = []
    let startedAt: number | null = null
    let firstChunk: number | null = null
    let firstText: number | null = null
    return {
        start() {
            startedAt = now()
            firstChunk = null
            firstText = null
        },
        chunk() {
            if (startedAt !== null && firstChunk === null) firstChunk = now() - startedAt
        },
        text() {
            if (startedAt !== null && firstText === null) firstText = now() - startedAt
        },
        finish(usage) {
            const at = startedAt ?? now()
            const tokens = tokensFromUsage(usage)
            steps.push({
                durationMs: now() - at,
                firstChunkMs: firstChunk,
                firstTextMs: firstText,
                inputTokens: tokens.input,
                cacheReadTokens: tokens.cacheRead,
                cacheWriteTokens: tokens.cacheWrite,
                reasoningTokens: tokens.reasoning,
                outputTokens: tokens.output,
            })
            startedAt = null
        },
        steps: () => [...steps],
    }
}

/** Resumo de números para o log Pino. */
export function toolStatsLog(stats: OpexTurnToolStats): Record<string, number | string | boolean> {
    const sum = (key: keyof OpexStepStats) => stats.steps.reduce((total, step) => total + (step[key] ?? 0), 0)
    return {
        mode: stats.mode,
        tools: stats.tools,
        steps: stats.steps.length,
        buscas: stats.buscas,
        execucoes: stats.execucoes,
        execucoesInvalidas: stats.execucoesInvalidas,
        ferramentasMudaram: stats.ferramentasMudaram,
        instrucoesMudaram: stats.instrucoesMudaram,
        inputTokens: sum("inputTokens"),
        cacheReadTokens: sum("cacheReadTokens"),
        cacheWriteTokens: sum("cacheWriteTokens"),
        outputTokens: sum("outputTokens"),
    }
}

export interface ToolLoadingSummary {
    mode: OpexTurnToolStats["mode"]
    turns: number
    steps: number
    toolsMedian: number
    inputTokens: number
    cacheReadTokens: number
    cacheWriteTokens: number
    /** Leitura do cache sobre a entrada total (0–1); `null` sem tokens de entrada. */
    cacheHitRate: number | null
    buscasPorTurno: number
    execucoesInvalidas: number
    turnosComMudanca: number
    firstTextMsMedian: number | null
}

const median = (values: number[]): number | null => {
    if (!values.length) return null
    const sorted = [...values].sort((a, b) => a - b)
    const middle = Math.floor(sorted.length / 2)
    return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2
}

/** Comparativo por modo (relatório do script `opex-tool-loading-report`): só somas, medianas e taxas. */
export function summarizeToolStats(rows: readonly OpexTurnToolStats[]): ToolLoadingSummary[] {
    const modes = [...new Set(rows.map((row) => row.mode))].sort()
    return modes.map((mode) => {
        const turns = rows.filter((row) => row.mode === mode)
        const steps = turns.flatMap((row) => row.steps)
        const total = (key: keyof OpexStepStats) => steps.reduce((sum, step) => sum + (step[key] ?? 0), 0)
        const inputTokens = total("inputTokens")
        const cacheReadTokens = total("cacheReadTokens")
        return {
            mode,
            turns: turns.length,
            steps: steps.length,
            toolsMedian: median(turns.map((row) => row.tools)) ?? 0,
            inputTokens,
            cacheReadTokens,
            cacheWriteTokens: total("cacheWriteTokens"),
            cacheHitRate: inputTokens > 0 ? cacheReadTokens / inputTokens : null,
            buscasPorTurno: turns.length ? turns.reduce((sum, row) => sum + row.buscas, 0) / turns.length : 0,
            execucoesInvalidas: turns.reduce((sum, row) => sum + row.execucoesInvalidas, 0),
            turnosComMudanca: turns.filter((row) => row.motivosMudanca.length > 0).length,
            firstTextMsMedian: median(turns.map((row) => row.steps.find((step) => step.firstTextMs !== null)?.firstTextMs).filter((value): value is number => typeof value === "number")),
        }
    })
}
