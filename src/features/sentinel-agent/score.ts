import { z } from "zod"
import type { JevAnswer, JevQuestion } from "@nandobfer/integracoes/modules/integrations/ia/ai/jev"
import { parseModelJson, type ModelJsonProblem } from "@/lib/ai/model-json"
import { SCORE_LEVELS, SENTINEL_CATEGORIES, SENTINEL_CATEGORY_LABELS, SENTINEL_CATEGORY_QUESTIONS, type SentinelCategory } from "./constants"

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

/** Perguntas do JEV de um item (plano) ou trecho (diff, com `inPlan`). */
export function buildJevScoreQuestions(input: { topics: readonly string[]; deviation: boolean }): Record<string, JevQuestion> {
    const questions: Record<string, JevQuestion> = {
        [LEVEL_QUESTION]: {
            type: "score",
            instructions: "Quanto esta mudança precisa de uma decisão humana do dono do produto antes de seguir? Escolha a situação que melhor descreve o trecho.",
            criteria: [...SCORE_LEVELS],
        },
    }
    for (const category of SENTINEL_CATEGORIES) questions[categoryKey(category)] = { type: "noul", instructions: SENTINEL_CATEGORY_QUESTIONS[category] }
    input.topics.forEach((topic, index) => {
        questions[topicKey(index)] = { type: "noul", instructions: `O trecho trata do tema "${topic}"?` }
    })
    if (input.deviation) {
        questions[IN_PLAN_QUESTION] = {
            type: "noul",
            instructions: "O plano aprovado descreve esta mudança (o que muda e onde), mesmo que com outras palavras?",
            criteria: { true: "O plano prevê esta mudança", false: "O plano não fala desta mudança ou prevê outra coisa" },
        }
    }
    return questions
}

/** Motivo legível: situação do nível mais as categorias. */
export function reasonOf(score: number, categories: readonly SentinelCategory[], topics: readonly string[] = []): string {
    const level = SCORE_LEVELS[Math.round((score / 100) * (SCORE_LEVELS.length - 1))]!
    const parts = [...categories.map((category) => SENTINEL_CATEGORY_LABELS[category]), ...topics.map((topic) => `Tema: ${topic}`)]
    return parts.length ? `${level.split(":")[0]} · ${parts.join(", ")}` : level
}

/** Respostas do JEV → nota; lança quando a pergunta principal não veio. */
export function parseJevScore(answers: Record<string, JevAnswer> | undefined, topics: readonly string[], deviation: boolean): ScoreResult {
    const level = answers?.[LEVEL_QUESTION]
    if (!level || level.type !== "score") throw new Error("O JEV não respondeu a nota do Agente Sentinela")
    const noul = (key: string) => {
        const answer = answers?.[key]
        return answer && answer.type === "noul" ? answer.noul : null
    }
    const score = levelToPercent(level.score)
    const categories = SENTINEL_CATEGORIES.filter((category) => (noul(categoryKey(category)) ?? 0) >= NOUL_YES)
    const matched = topics.filter((_, index) => (noul(topicKey(index)) ?? 0) >= NOUL_YES)
    return { score, categories, topics: matched, inPlan: deviation ? noul(IN_PLAN_QUESTION) : null, reason: reasonOf(score, categories, matched) }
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
        scores.set(item.id, { score, categories, topics: matched, inPlan: deviation ? (item.inPlan ?? null) : null, reason: item.reason?.trim() || reasonOf(score, categories, matched) })
    }
    return { scores, problem: null }
}
