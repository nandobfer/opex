import { z } from "zod"
import { DECISION_KINDS, DEVIATION_ANSWER_LABELS, PLAN_ITEMS_MAX, SCORE_LEVELS, SENTINEL_CATEGORIES, SENTINEL_CATEGORY_QUESTIONS } from "./constants"
import { hunkLines } from "./diff"
import { inPlanLabel } from "./decide"
import { extractJson } from "./score"
import type { DecisionOption, HumanReviewItem, PlanDecision, PlanItem, ReviewHunk } from "./types"

/**
 * Textos do Agente Sentinela (OPE-232): instruções do redator e do modelo que dá a nota, os pedidos e os
 * textos que voltam ao planejador e ao PR. Módulo puro.
 */

const withExtra = (base: string, extra: string) => (extra.trim() ? `${base}\n\n## Instruções adicionais do dono\n${extra.trim()}` : base)

// ── Redator: divisão do plano em itens ───────────────────────────────────────

export function splitInstructions(extra: string): string {
    return withExtra(
        [
            "Você é o Agente Sentinela do Opex. Divida um plano de implementação em ITENS: cada item é uma mudança ou escolha concreta do plano (um passo, uma regra, um campo, uma rota, um comportamento de tela, uma dependência).",
            "Regras:",
            "- `excerpt` é um trecho COPIADO LITERALMENTE do plano (uma ou poucas linhas), sem reescrever; ele é usado para localizar o item no texto.",
            "- `summary` resume o item em uma frase curta em pt-BR.",
            `- No máximo ${PLAN_ITEMS_MAX} itens; ignore cabeçalhos, listas de arquivos sem conteúdo e textos de contexto.`,
            "- Se um item apenas APLICA uma decisão do dono já registrada (lista \"Decisões anteriores\"), informe o id dela em `previousDecisionId`.",
            'Responda só com JSON: {"items":[{"excerpt":"…","summary":"…","previousDecisionId":null}]}',
        ].join("\n"),
        extra,
    )
}

export function splitPrompt(input: { taskTitle: string; plan: string; previous: readonly { id: string; question: string; answer: string }[] }): string {
    const previous = input.previous.length ? input.previous.map((entry) => `- ${entry.id}: ${entry.question} → ${entry.answer}`).join("\n") : "(nenhuma)"
    return [`# Tarefa\n${input.taskTitle}`, `# Decisões anteriores\n${previous}`, `# Plano\n${input.plan}`].join("\n\n")
}

const splitSchema = z.object({
    items: z.array(z.object({ excerpt: z.string(), summary: z.string().trim().max(400).optional().default(""), previousDecisionId: z.string().nullable().optional() })),
})

export function parseSplit(text: string): { excerpt: string; summary: string; previousDecisionId: string | null }[] | null {
    const parsed = splitSchema.safeParse(extractJson(text))
    if (!parsed.success) return null
    return parsed.data.items.map((item) => ({ excerpt: item.excerpt, summary: item.summary, previousDecisionId: item.previousDecisionId ?? null }))
}

// ── Redator: cards de decisão ────────────────────────────────────────────────

export function cardsInstructions(extra: string): string {
    return withExtra(
        [
            "Você é o Agente Sentinela do Opex. Para cada item do plano, redija um CARD DE DECISÃO para o dono do produto, em pt-BR.",
            "- `question`: pergunta curta e direta (até 140 caracteres).",
            "- `context`: uma frase com o porquê de a decisão importar (pode ser null).",
            `- \`kind\`: ${DECISION_KINDS.map((kind) => `"${kind}"`).join(" | ")} — single = escolha única, multiple = várias marcáveis, free = resposta livre (sem opções).`,
            "- `options` (2 a 5 nas escolhas): `label` curto e `description` opcional. Inclua SEMPRE a opção que o plano já adotou.",
            "- `recommended`: os índices (a partir de 0) das opções que o plano JÁ adotou. Vazio só na resposta livre.",
            "Não invente requisitos: as opções são alternativas plausíveis ao que o plano propõe.",
            'Responda só com JSON: {"cards":[{"id":"I1","question":"…","context":null,"kind":"single","options":[{"label":"…","description":null}],"recommended":[0]}]}',
        ].join("\n"),
        extra,
    )
}

export function cardsPrompt(input: { taskTitle: string; items: readonly Pick<PlanItem, "id" | "excerpt" | "summary" | "heading" | "reason">[] }): string {
    const items = input.items.map((item) => [`## ${item.id}${item.heading ? ` (seção: ${item.heading})` : ""}`, `Resumo: ${item.summary}`, `Por que pede o dono: ${item.reason ?? "—"}`, `Trecho do plano:\n${item.excerpt}`].join("\n"))
    return [`# Tarefa\n${input.taskTitle}`, `# Itens\n${items.join("\n\n")}`].join("\n\n")
}

const cardSchema = z.object({
    id: z.string(),
    question: z.string().trim().min(3).max(300),
    context: z.string().trim().max(600).nullable().optional(),
    kind: z.enum(DECISION_KINDS),
    options: z.array(z.object({ label: z.string().trim().min(1).max(200), description: z.string().trim().max(400).nullable().optional() })).max(6).optional().default([]),
    recommended: z.array(z.coerce.number().int().min(0)).optional().default([]),
})

export type DraftCard = Omit<PlanDecision, "answer" | "status" | "reusedFrom">

/** JSON do redator → cards por id do item (ids das opções estáveis: `o1`, `o2`…). */
export function parseCards(text: string): Map<string, DraftCard> {
    const json = extractJson(text) as { cards?: unknown } | null
    const list = Array.isArray(json?.cards) ? json.cards : []
    const cards = new Map<string, DraftCard>()
    for (const raw of list) {
        const parsed = cardSchema.safeParse(raw)
        if (!parsed.success) continue
        const card = parsed.data
        const options: DecisionOption[] = card.kind === "free" ? [] : card.options.map((option, index) => ({ id: `o${index + 1}`, label: option.label, description: option.description ?? null }))
        if (card.kind !== "free" && options.length < 2) continue
        const recommendedIds = card.recommended.filter((index) => index < options.length).map((index) => options[index]!.id)
        cards.set(card.id, { id: `d-${card.id}`, question: card.question, context: card.context ?? null, kind: card.kind, options, recommendedIds: card.kind === "single" ? recommendedIds.slice(0, 1) : recommendedIds })
    }
    return cards
}

/** Card de reserva quando o redator falha: resposta livre com o resumo do item. */
export function fallbackCard(item: Pick<PlanItem, "id" | "summary" | "reason">): DraftCard {
    return { id: `d-${item.id}`, question: `Como seguir com: ${item.summary || "este item do plano"}?`, context: item.reason, kind: "free", options: [], recommendedIds: [] }
}

// ── Nota por modelo de texto ─────────────────────────────────────────────────

export function scoreInstructions(input: { topics: readonly string[]; deviation: boolean; extra: string }): string {
    const levels = SCORE_LEVELS.map((level, index) => `${index + 1}. ${level}`).join("\n")
    const categories = SENTINEL_CATEGORIES.map((category) => `- ${category}: ${SENTINEL_CATEGORY_QUESTIONS[category]}`).join("\n")
    return withExtra(
        [
            "Você é o Agente Sentinela do Opex. Para cada item, diga quanto ele precisa de uma decisão humana do dono antes de seguir. Você NÃO procura bugs.",
            `Nível (level, 1 a 5):\n${levels}`,
            `Categorias (inclua as que se aplicam):\n${categories}`,
            input.topics.length ? `Temas que sempre exigem o dono (inclua em topics os que o item toca, com o texto exato): ${input.topics.map((topic) => `"${topic}"`).join(", ")}` : "",
            input.deviation ? "inPlan (0 a 1): o plano aprovado descreve esta mudança? 1 = descreve; 0 = não fala dela ou prevê outra coisa." : "",
            `Responda só com JSON: {"items":[{"id":"…","level":1,"categories":[],"topics":[],${input.deviation ? '"inPlan":0.5,' : ""}"reason":"motivo curto"}]}`,
        ]
            .filter(Boolean)
            .join("\n\n"),
        input.extra,
    )
}

// ── Textos que voltam ao planejador ──────────────────────────────────────────

function answerText(decision: PlanDecision): string {
    const answer = decision.answer
    if (!answer) return "(sem resposta)"
    const chosen = decision.options.filter((option) => answer.optionIds.includes(option.id)).map((option) => option.label)
    return [...chosen, ...(answer.otherText ? [`Outra resposta: ${answer.otherText}`] : []), ...(answer.freeText ? [answer.freeText] : [])].join("; ") || "(sem resposta)"
}

export const decisionAnswerText = answerText

/** "Aplicar decisões e revisar o plano": as respostas estruturadas ao planejador. */
export function decisionsFeedback(items: readonly PlanItem[]): string {
    const blocks = items
        .filter((item) => item.decision?.answer && item.decision.status !== "reused")
        .map((item, index) => {
            const decision = item.decision!
            const adopted = decision.options.filter((option) => decision.recommendedIds.includes(option.id)).map((option) => option.label)
            return [
                `### ${index + 1}. ${decision.question}`,
                `Trecho do plano: "${item.excerpt.replace(/\s+/g, " ").slice(0, 400)}"`,
                `O plano adotava: ${adopted.length ? adopted.join("; ") : "—"}`,
                `Resposta do dono: ${answerText(decision)}`,
            ].join("\n")
        })
    return [
        "## Decisões do dono (Agente Sentinela)",
        "O dono respondeu às decisões que o Agente Sentinela apontou no plano. Revise o plano para refletir EXATAMENTE estas respostas (onde a resposta é igual ao que o plano adotava, mantenha).",
        ...blocks,
    ].join("\n\n")
}

/** "Enviar decisões ao planejador" (D10): as respostas aos desvios da implementação. */
export function deviationsFeedback(hunks: readonly ReviewHunk[]): string {
    const blocks = hunks
        .filter((hunk) => hunk.cls === "deviation" && hunk.answer)
        .map((hunk, index) => {
            const answer = hunk.answer!
            const label = DEVIATION_ANSWER_LABELS[answer.answer].label
            return [
                `### ${index + 1}. ${hunk.file} (${hunkLines(hunk)})`,
                `Motivo do Sentinela: ${hunk.reason ?? "—"} · ${inPlanLabel(hunk.inPlan)}`,
                `Decisão do dono: ${label}${answer.text ? ` — ${answer.text}` : ""}`,
                "```diff",
                hunk.text.slice(0, 1500),
                "```",
            ].join("\n")
        })
    return [
        "## Desvios da implementação (Agente Sentinela)",
        "A implementação fez mudanças que o plano aprovado não previa. O dono decidiu cada uma abaixo. Revise o plano para incorporar estas decisões: o que deve ser MANTIDO passa a constar do plano; o que deve ser REVERTIDO ou mudado vira passo explícito de correção.",
        ...blocks,
    ].join("\n\n")
}

// ── Revisão humana (mesa e PR) ───────────────────────────────────────────────

export function humanReviewItems(hunks: readonly ReviewHunk[], threshold: number): HumanReviewItem[] {
    return hunks
        .filter((hunk) => hunk.cls !== "ok" && (hunk.cls === "deviation" || (hunk.score ?? 0) >= threshold))
        .map((hunk) => ({ file: hunk.file, lines: hunkLines(hunk), score: hunk.score ?? 0, reason: hunk.reason, deviation: hunk.cls === "deviation" || hunk.cls === "carried" }))
        .sort((a, b) => b.score - a.score)
}

/** Seção "Revisão humana" pedida ao agente do PR (vazia quando não há trecho de nota alta). */
export function humanReviewPrSection(items: readonly HumanReviewItem[]): string {
    if (!items.length) return ""
    const rows = items.map((item) => `| \`${item.file}\` | ${item.lines} | ${item.score}% | ${(item.reason ?? "—").replace(/\|/g, "/")} |`)
    return [
        "",
        "Inclua na descrição do PR (ou no comentário de atualização, se o PR já existe) a seção abaixo, sem alterar o conteúdo — são os trechos que o Agente Sentinela marcou para o dono ler:",
        "",
        "## Revisão humana",
        "",
        "| Arquivo | Linhas | Nota | Motivo |",
        "|---|---|---|---|",
        ...rows,
    ].join("\n")
}
