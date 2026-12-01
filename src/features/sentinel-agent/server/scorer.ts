import { SCORE_CONCURRENCY } from "../constants"
import { scoreInstructions } from "../prompt"
import { buildJevScoreQuestions, parseJevScore, parseTextScores, type ScoreResult } from "../score"
import { callSignal, generateText, log, mapLimited, type SentinelCall, type SentinelUsage } from "./generate"

/**
 * Quem dá a nota (OPE-232): o JEV (uma chamada por item/trecho, perguntas tipadas) ou um modelo de texto (um
 * JSON por lote). Item sem nota fica `null` (não vira decisão nem desvio); TODOS sem nota = falha da avaliação.
 */

export interface ScoreEntry {
    id: string
    /** Estado julgado pelo JEV (objeto JSON). */
    state: Record<string, unknown>
    /** O mesmo conteúdo em texto, para o modelo de texto. */
    text: string
}

const TEXT_BATCH = 15

export async function scoreEntries(call: SentinelCall, entries: readonly ScoreEntry[], options: { topics: readonly string[]; deviation: boolean; context: string; extra: string }, usage: SentinelUsage): Promise<Map<string, ScoreResult | null>> {
    const scores = new Map<string, ScoreResult | null>()
    if (!entries.length) return scores
    if (call.provider === "jev") {
        const { askJevSystemOne } = await import("@nandobfer/integracoes/modules/integrations/ia/ai/jev")
        const questions = buildJevScoreQuestions({ topics: options.topics, deviation: options.deviation })
        await mapLimited(
            entries,
            SCORE_CONCURRENCY,
            async (entry) => {
                try {
                    const response = await askJevSystemOne({ model: call.model, state: entry.state, questions, signal: callSignal(call), tracking: { feature: call.jevFeature, subject: call.subject } })
                    scores.set(entry.id, parseJevScore(response.answers, options.topics, options.deviation))
                } catch (error) {
                    if (call.signal?.aborted) throw error
                    log.warn({ subject: call.subject, item: entry.id, reason: error instanceof Error ? error.message : String(error) }, "[sentinela] nota do JEV falhou para um item")
                    scores.set(entry.id, null)
                }
            },
            call.signal,
        )
    } else {
        const instructions = scoreInstructions({ topics: options.topics, deviation: options.deviation, extra: options.extra })
        for (let start = 0; start < entries.length; start += TEXT_BATCH) {
            const batch = entries.slice(start, start + TEXT_BATCH)
            const prompt = [options.context, "# Itens", ...batch.map((entry) => `## ${entry.id}\n${entry.text}`)].join("\n\n")
            let parsed = new Map<string, ScoreResult>()
            try {
                parsed = parseTextScores(await generateText(call, { instructions, prompt }, usage), options.topics, options.deviation)
            } catch (error) {
                if (call.signal?.aborted) throw error
                log.warn({ subject: call.subject, reason: error instanceof Error ? error.message : String(error) }, "[sentinela] nota do modelo de texto falhou para um lote")
            }
            for (const entry of batch) scores.set(entry.id, parsed.get(entry.id) ?? null)
        }
    }
    if ([...scores.values()].every((score) => score === null)) throw new Error("Nenhum item recebeu nota: confira o provedor de quem dá a nota do Agente Sentinela")
    return scores
}
