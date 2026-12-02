import { SCORE_CONCURRENCY } from "../constants"
import { jevBatchDone, jevBatchStart, scoreStepTitle } from "../output"
import { scoreInstructions } from "../prompt"
import { buildJevScoreQuestions, parseJevScore, parseTextScores, type ScoreResult } from "../score"
import { callSignal, generateText, log, mapLimited, type SentinelCall, type SentinelUsage } from "./generate"
import { CHAIN_EXHAUSTED_MESSAGE, runSentinelChain } from "./model-chain"

/**
 * Quem dá a nota (OPE-232): o JEV (uma pergunta por item/trecho, perguntas tipadas) ou um modelo de texto (um JSON
 * por lote). Item sem nota fica `null` (não vira decisão nem desvio); TODOS sem nota = falha da avaliação.
 *
 * Fallbacks (D12): cada lote de até 15 itens passa pela corrente da nota. Um lote do JEV em que TODAS as perguntas
 * falham é falha do provedor e troca de modelo — inclusive para um modelo de texto, que dá a nota no mesmo formato
 * (D12c). Item que falha sozinho no JEV (com os outros respondidos) fica sem nota, como antes. Resposta do modelo
 * de texto fora do formato não troca de modelo: os itens do lote ficam sem nota.
 */

export interface ScoreEntry {
    id: string
    /** Estado julgado pelo JEV (objeto JSON). */
    state: Record<string, unknown>
    /** O mesmo conteúdo em texto, para o modelo de texto. */
    text: string
}

export interface ScoreOptions {
    topics: readonly string[]
    deviation: boolean
    context: string
    extra: string
}

const BATCH = 15

type BatchRaw = { kind: "jev"; answers: Map<string, Parameters<typeof parseJevScore>[0] | null> } | { kind: "text"; text: string }

/** Lote atual e total (título do bloco ao vivo na Saída da IA, OPE-235). */
interface BatchPosition {
    index: number
    total: number
}

async function askBatch(call: SentinelCall, batch: readonly ScoreEntry[], options: ScoreOptions, usage: SentinelUsage, position: BatchPosition): Promise<BatchRaw> {
    if (call.provider === "jev") {
        // O JEV não gera texto: a saída ao vivo mostra o andamento do lote.
        call.onText?.(jevBatchStart(position.index, position.total, batch.length))
        const { askJevSystemOne } = await import("@nandobfer/integracoes/modules/integrations/ia/ai/jev")
        const questions = buildJevScoreQuestions({ topics: options.topics, deviation: options.deviation })
        const answers = new Map<string, Parameters<typeof parseJevScore>[0] | null>()
        let firstError: unknown = null
        await mapLimited(
            batch,
            SCORE_CONCURRENCY,
            async (entry) => {
                try {
                    const response = await askJevSystemOne({ model: call.model, state: entry.state, questions, signal: callSignal(call), tracking: { feature: call.jevFeature, subject: call.subject } })
                    answers.set(entry.id, response.answers)
                } catch (error) {
                    if (call.signal?.aborted) throw error
                    firstError ??= error
                    log.warn({ subject: call.subject, item: entry.id, reason: error instanceof Error ? error.message : String(error) }, "[sentinela] nota do JEV falhou para um item")
                    answers.set(entry.id, null)
                }
            },
            call.signal,
        )
        call.onText?.(jevBatchDone([...answers.values()].filter((value) => value !== null).length, batch.length))
        // Lote inteiro sem resposta: falha do provedor (troca para o próximo modelo da corrente).
        if (batch.length && [...answers.values()].every((value) => value === null)) throw firstError ?? new Error("O JEV não respondeu")
        return { kind: "jev", answers }
    }
    const instructions = scoreInstructions({ topics: options.topics, deviation: options.deviation, extra: options.extra })
    const prompt = [options.context, "# Itens", ...batch.map((entry) => `## ${entry.id}\n${entry.text}`)].join("\n\n")
    return { kind: "text", text: await generateText(call, { instructions, prompt, step: scoreStepTitle(options.deviation, position.index, position.total) }, usage) }
}

export async function scoreEntries(chain: readonly SentinelCall[], entries: readonly ScoreEntry[], options: ScoreOptions, usage: SentinelUsage, signal?: AbortSignal): Promise<Map<string, ScoreResult | null>> {
    const scores = new Map<string, ScoreResult | null>()
    if (!entries.length) return scores
    let exhausted: string | null = null
    const total = Math.ceil(entries.length / BATCH)
    for (let start = 0; start < entries.length; start += BATCH) {
        const batch = entries.slice(start, start + BATCH)
        const position = { index: start / BATCH + 1, total }
        try {
            const { value } = await runSentinelChain("scorer", chain, usage, (call) => askBatch(call, batch, options, usage, position), signal)
            if (value.kind === "jev") {
                for (const entry of batch) {
                    const answers = value.answers.get(entry.id)
                    scores.set(entry.id, answers ? parseJevScore(answers, options.topics, options.deviation) : null)
                }
            } else {
                // Formato inválido não troca de modelo (D12d): os itens do lote ficam sem nota.
                let parsed = new Map<string, ScoreResult>()
                try {
                    const read = parseTextScores(value.text, options.topics, options.deviation)
                    if (read.problem) log.warn({ ...read.problem, length: value.text.length }, "[sentinela] resposta da nota sem a lista de itens")
                    parsed = read.scores
                } catch (error) {
                    log.warn({ reason: error instanceof Error ? error.message : String(error) }, "[sentinela] resposta da nota fora do formato")
                }
                for (const entry of batch) scores.set(entry.id, parsed.get(entry.id) ?? null)
            }
        } catch (error) {
            if (signal?.aborted) throw error
            const message = error instanceof Error ? error.message : String(error)
            if (message.startsWith(CHAIN_EXHAUSTED_MESSAGE)) exhausted = message
            log.warn({ reason: message }, "[sentinela] nota falhou para um lote")
            for (const entry of batch) scores.set(entry.id, null)
        }
    }
    if ([...scores.values()].every((score) => score === null)) throw new Error(exhausted ?? "Nenhum item recebeu nota: confira o provedor de quem dá a nota do Agente Sentinela")
    return scores
}
