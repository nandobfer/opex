import { EXPLAIN_BATCH } from "../constants"
import { explainStepTitle, type SentinelTextSink } from "../output"
import { explainInstructions, explainPrompt, parseExplanations } from "../prompt"
import type { SentinelRunSettings } from "../schemas"
import type { DeviationExplanation, ReviewHunk } from "../types"
import { log, type SentinelUsage } from "./generate"
import { chainOf, writerText } from "./triage"

/**
 * Explicação dos desvios pelo redator (OPE-238): cada trecho `deviation` da conferência ganha, em linguagem
 * natural, o que o plano aprovado previa, o que a implementação fez e o efeito. Trechos `flag`/`ok`/`carried` não
 * passam pelo redator (R1). Falha nunca derruba a conferência: o desvio fica sem explicação (o card mostra o
 * motivo da nota, OPE-249) e conta em `missing`; só o cancelamento da mesa é relançado.
 */

export interface ExplainInput {
    settings: SentinelRunSettings
    taskTitle: string
    /** Plano aprovado, já cortado no limite da avaliação. */
    planText: string
    /** Decisões do dono na triagem da versão aprovada (OPE-248, regra 4), já em texto; vazio sem triagem. */
    decisions?: string
    hunks: readonly ReviewHunk[]
    subject: string
    signal?: AbortSignal
    onText?: SentinelTextSink
    /** Só o andamento na saída ao vivo, sem as explicações (OPE-249: elas ficam na aba Sentinela). */
    progressOnly?: boolean
}

export async function explainDeviations(input: ExplainInput, usage: SentinelUsage): Promise<{ hunks: ReviewHunk[]; missing: number }> {
    const deviations = input.hunks.filter((hunk) => hunk.cls === "deviation")
    if (!deviations.length) return { hunks: [...input.hunks], missing: 0 }
    const explanations = new Map<string, DeviationExplanation>()
    const batches: ReviewHunk[][] = []
    for (let index = 0; index < deviations.length; index += EXPLAIN_BATCH) batches.push(deviations.slice(index, index + EXPLAIN_BATCH))
    for (const [index, batch] of batches.entries()) {
        if (input.signal?.aborted) throw input.signal.reason ?? new Error("Interrompido")
        try {
            const chain = chainOf(input.settings, "writer", "review", input)
            const text = await writerText(
                chain,
                { instructions: explainInstructions(input.settings.instructions), prompt: explainPrompt({ taskTitle: input.taskTitle, plan: input.planText, decisions: input.decisions ?? "", hunks: batch }), step: explainStepTitle(index + 1, batches.length) },
                usage,
                input.signal,
            )
            const ids = new Set(batch.map((hunk) => hunk.id))
            const parsed = parseExplanations(text)
            if (parsed.problem) log.warn({ subject: input.subject, ...parsed.problem, length: text.length }, "[sentinela] resposta do redator sem as explicações dos desvios")
            for (const [id, explanation] of parsed.explanations) if (ids.has(id)) explanations.set(id, explanation)
        } catch (error) {
            if (input.signal?.aborted) throw error
            log.warn({ subject: input.subject, reason: error instanceof Error ? error.message : String(error) }, "[sentinela] o redator não explicou os desvios: os cards mostram só o motivo da nota")
        }
    }
    const hunks = input.hunks.map((hunk) => (hunk.cls === "deviation" ? { ...hunk, explanation: explanations.get(hunk.id) ?? null } : hunk))
    return { hunks, missing: deviations.filter((hunk) => !explanations.has(hunk.id)).length }
}
