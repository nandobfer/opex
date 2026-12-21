import { z } from "zod"
import type { DecisionAnswer } from "@nandobfer/integracoes/modules/integrations/ia/ai/decide"
import type { JevQuestion } from "@nandobfer/integracoes/modules/integrations/ia/ai/jev"
import { parseModelJson, type ModelJsonProblem } from "@/lib/ai/model-json"
import { REVIEW_SCORE_LEVELS, SCORE_LEVELS, SENTINEL_CATEGORIES, SENTINEL_CATEGORY_LABELS, SENTINEL_CATEGORY_QUESTIONS, type SentinelCategory } from "./constants"

/**
 * Nota do Sentinela (OPE-232): uma pergunta `score` de 5 níveis descritos como situações + perguntas `noul`
 * atômicas por categoria e por tema obrigatório (e, no desvio, "o plano aprovado descreve esta mudança?").
 * O JEV responde as perguntas; com um modelo de texto, a mesma escala vem num JSON. Módulo puro.
 */

export interface ScoreResult {
    /** 0–100 (valor esperado dos níveis: 0, 25, 50, 75, 100). */
    score: number
    categories: SentinelCategory[]
    /** Temas obrigatórios (texto exato da configuração) que o item toca. */
    topics: string[]
    inPlan: number | null
    reason: string | null
}

const NOUL_YES = 0.5
const LEVEL_QUESTION = "level"
const IN_PLAN_QUESTION = "inPlan"
const categoryKey = (category: SentinelCategory) => `cat_${category}`
const topicKey = (index: number) => `topic_${index}`

/** Posição fracionária do `score` (0 a N-1) → %. */
export function levelToPercent(position: number, levels = SCORE_LEVELS.length): number {
    const top = levels - 1
    const clamped = Math.max(0, Math.min(top, position))
    return Math.round((clamped / top) * 100)
}

/** Escala da nota: a da triagem ou a da conferência de desvios (OPE-248). */
export const scoreLevelsOf = (deviation: boolean): readonly string[] => (deviation ? REVIEW_SCORE_LEVELS : SCORE_LEVELS)

/** Pergunta principal da conferência (OPE-248): julgada contra o que o dono decidiu, não contra o texto do plano. */
export const REVIEW_LEVEL_INSTRUCTIONS =
    "Esta mudança cria uma decisão que o dono não tomou e que muda o que ele aprovou? A referência é o que foi decidido: o plano aprovado mais as decisões do dono. Não estar escrito no plano NÃO é motivo para nota alta quando a mudança decorre do plano ou de uma decisão (nomes, código auxiliar, testes do pedido, ajustes de tela, validações e mensagens). Escolha a situação que melhor descreve o trecho."

/** Pergunta da cobertura na conferência (o campo continua `inPlan`, 0–1). */
export const IN_PLAN_INSTRUCTIONS = "Esta mudança decorre do plano aprovado ou de uma decisão do dono, mesmo sem estar escrita literalmente (é o jeito de cumprir o que foi aprovado)?"

/** Perguntas (formato do JEV, para qualquer modelo de decisão — OPE-268) de um item (plano) ou trecho (diff, com `inPlan`). */
export function buildJevScoreQuestions(input: { topics: readonly string[]; deviation: boolean }): Record<string, JevQuestion> {
    const questions: Record<string, JevQuestion> = {
        [LEVEL_QUESTION]: {
            type: "score",
            instructions: input.deviation ? REVIEW_LEVEL_INSTRUCTIONS : "Quanto esta mudança precisa de uma decisão humana do dono do produto antes de seguir? Escolha a situação que melhor descreve o trecho.",
            criteria: [...scoreLevelsOf(input.deviation)],
        },
    }
    for (const category of SENTINEL_CATEGORIES) questions[categoryKey(category)] = { type: "noul", instructions: SENTINEL_CATEGORY_QUESTIONS[category] }
    input.topics.forEach((topic, index) => {
        questions[topicKey(index)] = { type: "noul", instructions: `O trecho trata do tema "${topic}"?` }
    })
    if (input.deviation) {
        questions[IN_PLAN_QUESTION] = {
            type: "noul",
            instructions: IN_PLAN_INSTRUCTIONS,
            criteria: { true: "Decorre do plano aprovado ou de uma decisão do dono", false: "Muda o que foi aprovado ou trata de algo que o dono não decidiu" },
        }
    }
    return questions
}

/** Motivo legível: situação do nível mais as categorias. */
export function reasonOf(score: number, categories: readonly SentinelCategory[], topics: readonly string[] = [], deviation = false): string {
    const levels = scoreLevelsOf(deviation)
    const level = levels[Math.round((score / 100) * (levels.length - 1))]!
    const parts = [...categories.map((category) => SENTINEL_CATEGORY_LABELS[category]), ...topics.map((topic) => `Tema: ${topic}`)]
    return parts.length ? `${level.split(":")[0]} · ${parts.join(", ")}` : level
}

/** Respostas do modelo de decisão (formato do JEV) → nota; lança quando a pergunta principal não veio. */
export function parseJevScore(answers: Record<string, DecisionAnswer> | undefined, topics: readonly string[], deviation: boolean): ScoreResult {
    const level = answers?.[LEVEL_QUESTION]
    if (!level || level.type !== "score") throw new Error("O modelo de decisão não respondeu a nota do Agente Sentinela")
    const noul = (key: string) => {
        const answer = answers?.[key]
        return answer && answer.type === "noul" ? answer.noul : null
    }
    const score = levelToPercent(level.score)
    const categories = SENTINEL_CATEGORIES.filter((category) => (noul(categoryKey(category)) ?? 0) >= NOUL_YES)
    const matched = topics.filter((_, index) => (noul(topicKey(index)) ?? 0) >= NOUL_YES)
    return { score, categories, topics: matched, inPlan: deviation ? noul(IN_PLAN_QUESTION) : null, reason: reasonOf(score, categories, matched, deviation) }
}

const textScoreSchema = z.object({
    items: z.array(
        z.object({
            id: z.string(),
            level: z.coerce.number().min(1).max(5),
            categories: z.array(z.string()).optional().default([]),
            topics: z.array(z.string()).optional().default([]),
            inPlan: z.coerce.number().min(0).max(1).nullable().optional(),
            reason: z.string().trim().max(600).nullable().optional(),
        }),
    ),
})

/** JSON do modelo de texto → nota por id (itens ausentes ficam de fora); `problem` quando o JSON não pôde ser lido. */
export function parseTextScores(text: string, topics: readonly string[], deviation: boolean): { scores: Map<string, ScoreResult>; problem: ModelJsonProblem | null } {
    const parsed = parseModelJson(text, textScoreSchema)
    const scores = new Map<string, ScoreResult>()
    if (!parsed.ok) return { scores, problem: parsed.problem }
    const lowerTopics = topics.map((topic) => topic.toLowerCase())
    for (const item of parsed.data.items) {
        const score = levelToPercent(item.level - 1)
        const categories = SENTINEL_CATEGORIES.filter((category) => item.categories.includes(category))
        const matched = topics.filter((_, index) => item.topics.some((value) => value.toLowerCase() === lowerTopics[index]))
        scores.set(item.id, { score, categories, topics: matched, inPlan: deviation ? (item.inPlan ?? null) : null, reason: item.reason?.trim() || reasonOf(score, categories, matched, deviation) })
    }
    return { scores, problem: null }
}
