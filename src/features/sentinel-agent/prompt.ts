import { z } from "zod"
import { parseModelJson, type ModelJsonProblem } from "@/lib/ai/model-json"
import { redactSecretText } from "@/lib/secrets/redact-text"
import { DECISION_KINDS, DEVIATION_ANSWER_LABELS, DEVIATION_EXPLANATION_LABELS, DEVIATION_EXPLANATION_PARTS, EXPLAIN_HUNK_MAX, EXPLANATION_PART_MAX, PLAN_ITEMS_MAX, REVIEW_SCORE_LEVELS, SCORE_LEVELS, SENTINEL_CATEGORIES, SENTINEL_CATEGORY_LABELS, SENTINEL_CATEGORY_QUESTIONS } from "./constants"
import { hunkLines } from "./diff"
import { inPlanLabel } from "./decide"
import type { DecisionOption, DeviationExplanation, HumanReviewItem, PlanDecision, PlanItem, ReviewHunk } from "./types"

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

export type SplitItem = { excerpt: string; summary: string; previousDecisionId: string | null }

/** JSON do redator → itens do plano; sem a lista, o motivo (sem JSON, JSON inválido ou fora do formato). */
export function parseSplit(text: string): { items: SplitItem[] } | { problem: ModelJsonProblem } {
    const parsed = parseModelJson(text, splitSchema)
    if (!parsed.ok) return { problem: parsed.problem }
    return { items: parsed.data.items.map((item) => ({ excerpt: item.excerpt, summary: item.summary, previousDecisionId: item.previousDecisionId ?? null })) }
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

const cardsListSchema = z.object({ cards: z.array(z.unknown()) })

/** JSON do redator → cards por id do item (ids das opções estáveis: `o1`, `o2`…); `problem` sem a lista. */
export function parseCards(text: string): { cards: Map<string, DraftCard>; problem: ModelJsonProblem | null } {
    const parsed = parseModelJson(text, cardsListSchema)
    const list = parsed.ok ? parsed.data.cards : []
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
    return { cards, problem: parsed.ok ? null : parsed.problem }
}

/** Card de reserva quando o redator falha: resposta livre com o resumo do item. */
export function fallbackCard(item: Pick<PlanItem, "id" | "summary" | "reason">): DraftCard {
    return { id: `d-${item.id}`, question: `Como seguir com: ${item.summary || "este item do plano"}?`, context: item.reason, kind: "free", options: [], recommendedIds: [] }
}

// ── Nota por modelo de texto ─────────────────────────────────────────────────

export function scoreInstructions(input: { topics: readonly string[]; deviation: boolean; extra: string }): string {
    const levels = (input.deviation ? REVIEW_SCORE_LEVELS : SCORE_LEVELS).map((level, index) => `${index + 1}. ${level}`).join("\n")
    const categories = SENTINEL_CATEGORIES.map((category) => `- ${category}: ${SENTINEL_CATEGORY_QUESTIONS[category]}`).join("\n")
    return withExtra(
        [
            input.deviation
                ? "Você é o Agente Sentinela do Opex e confere a IMPLEMENTAÇÃO contra o que o dono DECIDIU: o plano aprovado mais as decisões do dono (lista \"Decisões do dono\"). Decisão tomada é decisão tomada. Para cada trecho do diff, diga se ele cria uma decisão que o dono não tomou e que muda o que ele aprovou. Não estar escrito no plano NÃO é motivo para nota alta: o que decorre do plano ou de uma decisão (nomes de arquivos e funções, código auxiliar, testes do pedido, ajustes de tela, validações e mensagens necessárias) fica nos níveis baixos. Você NÃO procura bugs."
                : "Você é o Agente Sentinela do Opex. Para cada item, diga quanto ele precisa de uma decisão humana do dono antes de seguir. Você NÃO procura bugs.",
            `Nível (level, 1 a 5):\n${levels}`,
            `Categorias (inclua as que se aplicam):\n${categories}`,
            input.topics.length ? `Temas que sempre exigem o dono (inclua em topics os que o item toca, com o texto exato): ${input.topics.map((topic) => `"${topic}"`).join(", ")}` : "",
            input.deviation ? "inPlan (0 a 1): a mudança decorre do plano aprovado ou de uma decisão do dono, mesmo sem estar escrita literalmente? 1 = decorre; 0 = muda o que foi aprovado ou trata de algo que o dono não decidiu." : "",
            `Responda só com JSON: {"items":[{"id":"…","level":1,"categories":[],"topics":[],${input.deviation ? '"inPlan":0.5,' : ""}"reason":"motivo curto"}]}`,
        ]
            .filter(Boolean)
            .join("\n\n"),
        input.extra,
    )
}

// ── Redator: explicação dos desvios (OPE-238) ──────────────────────────────────

export function explainInstructions(extra: string): string {
    return withExtra(
        [
            "Você é o Agente Sentinela do Opex. Cada trecho abaixo é um DESVIO: uma mudança da implementação que o dono não decidiu (nem no plano aprovado nem nas decisões dele) ou que muda o que ele aprovou.",
            "Para cada trecho, explique ao dono do produto, em pt-BR, em linguagem natural e sem citar código:",
            '- `planned`: o que o plano aprovado ou as decisões do dono previam sobre isto. Se a mudança decorre de uma decisão respondida, diga isso ("Decorre da decisão: …", com a pergunta e a resposta). Só quando nem o plano nem as decisões falam disso, escreva "O plano não falava disso."',
            "- `changed`: o que a implementação fez de diferente.",
            "- `effect`: o efeito prático no comportamento ou na regra de negócio.",
            `Cada campo em uma ou duas frases (até ${EXPLANATION_PART_MAX} caracteres).`,
            "Nunca repita valores de variáveis de ambiente, tokens, senhas, chaves ou outras credenciais que apareçam no trecho: cite só o nome.",
            'Responda só com JSON: {"items":[{"id":"H1","planned":"…","changed":"…","effect":"…"}]}',
        ].join("\n"),
        extra,
    )
}

type ExplainHunk = Pick<ReviewHunk, "id" | "file" | "oldStart" | "oldLines" | "newStart" | "newLines" | "text" | "categories" | "topics" | "reason" | "inPlan">

/** Pedido ao redator: a tarefa, o plano aprovado e os desvios (diff sem segredos e cortado em `EXPLAIN_HUNK_MAX`). */
export function explainPrompt(input: { taskTitle: string; plan: string; decisions?: string; hunks: readonly ExplainHunk[] }): string {
    const hunks = input.hunks.map((hunk) => {
        const diff = redactSecretText(hunk.text)
        const cut = diff.length > EXPLAIN_HUNK_MAX ? `${diff.slice(0, EXPLAIN_HUNK_MAX)}\n… (trecho cortado)` : diff
        return [
            `## ${hunk.id} · ${hunk.file} (${hunkLines(hunk)})`,
            `Categorias: ${hunk.categories.length ? hunk.categories.map((category) => SENTINEL_CATEGORY_LABELS[category]).join(", ") : "—"}`,
            `Temas: ${hunk.topics.length ? hunk.topics.join(", ") : "—"}`,
            `Motivo do Sentinela: ${hunk.reason ?? "—"} · ${inPlanLabel(hunk.inPlan)}`,
            "```diff",
            cut,
            "```",
        ].join("\n")
    })
    return [`# Tarefa\n${input.taskTitle}`, `# Plano aprovado\n${input.plan}`, `# Decisões do dono\n${input.decisions?.trim() || "(nenhuma)"}`, `# Desvios\n${hunks.join("\n\n")}`].join("\n\n")
}

// ── Referência da conferência: o que o dono decidiu (OPE-248) ────────────────────────────

/** Teto do texto das decisões enviado à nota e à explicação da conferência. */
export const DECISIONS_REFERENCE_MAX = 8_000

/** Uma decisão tomada na triagem da versão aprovada (respondida, recomendada ou reaproveitada). */
export interface DecidedEntry {
    question: string
    answer: string
    excerpt: string
}

type ReferenceItem = Pick<PlanItem, "excerpt" | "summary" | "decision" | "decidedIn"> & Partial<Pick<PlanItem, "hash" | "decidedFrom">>

/** Itens das triagens anteriores da mesa, por id da triagem: de onde vêm as decisões reaproveitadas ou aplicadas. */
export type DecisionOrigins = ReadonlyMap<string, readonly ReferenceItem[]>

/**
 * A decisão que o dono respondeu de fato (OPE-248): a reaproveitada vem do item de mesmo trecho na triagem de
 * origem, e a aplicada ("decidida em vN") vem da decisão apontada por `decidedFrom` — a pergunta e as opções da
 * origem, que são as que os ids da resposta numeram. Sem a origem, a decisão do próprio item (ou nenhuma).
 */
function originDecision(item: ReferenceItem, origins: DecisionOrigins, depth = 0): PlanDecision | null {
    if (depth > 10) return item.decision?.answer ? item.decision : null
    const decision = item.decision
    if (decision?.answer && decision.status === "reused" && decision.reusedFrom && item.hash) {
        const source = origins.get(decision.reusedFrom.triageId)?.find((entry) => entry.hash === item.hash && entry.decision?.answer)
        if (source) return originDecision(source, origins, depth + 1) ?? decision
    }
    if (decision?.answer) return decision
    if (item.decidedFrom) {
        const source = origins.get(item.decidedFrom.triageId)?.find((entry) => entry.decision?.id === item.decidedFrom!.decisionId)
        if (source) return originDecision(source, origins, depth + 1)
    }
    return null
}

/** Decisões respondidas da triagem (itens com resposta e itens "decididos em vN") → entradas da referência. */
export function decidedEntries(items: readonly ReferenceItem[], origins: DecisionOrigins = new Map()): DecidedEntry[] {
    const out: DecidedEntry[] = []
    for (const item of items) {
        const excerpt = item.excerpt.replace(/\s+/g, " ").trim().slice(0, 300)
        const decision = originDecision(item, origins)
        if (decision) out.push({ question: decision.question, answer: answerText(decision), excerpt })
        // Item antigo sem o vínculo (ou origem não encontrada): só a versão.
        else if (item.decidedIn) out.push({ question: item.summary || "Item do plano", answer: `decidido no plano v${item.decidedIn}`, excerpt })
    }
    return out
}

/** Texto das decisões do dono (`pergunta → resposta (trecho)`), cortado em `DECISIONS_REFERENCE_MAX`; vazio sem decisões. */
export function decisionsReferenceText(entries: readonly DecidedEntry[], max = DECISIONS_REFERENCE_MAX): string {
    if (!entries.length) return ""
    const lines: string[] = []
    let size = 0
    for (const entry of entries) {
        const line = `- ${entry.question} → ${entry.answer}${entry.excerpt ? ` (trecho: "${entry.excerpt}")` : ""}`
        if (size + line.length + 1 > max) {
            lines.push(`… (${entries.length - lines.length} decisão(ões) cortada(s))`)
            break
        }
        lines.push(line)
        size += line.length + 1
    }
    return lines.join("\n")
}

const explanationPart = z
    .string()
    .trim()
    .min(1)
    .transform((text) => redactSecretText(text).slice(0, EXPLANATION_PART_MAX))
const explanationSchema = z.object({ id: z.string(), planned: explanationPart, changed: explanationPart, effect: explanationPart })

const explanationsListSchema = z.object({ items: z.array(z.unknown()) })

/** JSON do redator → explicações por id do trecho; item inválido é descartado sozinho; segredos removidos; `problem` sem a lista. */
export function parseExplanations(text: string): { explanations: Map<string, DeviationExplanation>; problem: ModelJsonProblem | null } {
    const json = parseModelJson(text, explanationsListSchema)
    const list = json.ok ? json.data.items : []
    const out = new Map<string, DeviationExplanation>()
    for (const raw of list) {
        const parsed = explanationSchema.safeParse(raw)
        if (!parsed.success) continue
        const { id, planned, changed, effect } = parsed.data
        out.set(id, { planned, changed, effect })
    }
    return { explanations: out, problem: json.ok ? null : json.problem }
}

/** As três linhas rotuladas da explicação (texto ao planejador). */
export const explanationLines = (explanation: DeviationExplanation) => DEVIATION_EXPLANATION_PARTS.map((part) => `${DEVIATION_EXPLANATION_LABELS[part]}: ${explanation[part]}`)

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
            // Com a explicação do redator, vai só o texto (OPE-238, R2); sem ela (falha ou conferência antiga), o diff.
            const body = hunk.explanation ? explanationLines(hunk.explanation) : ["```diff", hunk.text.slice(0, 1500), "```"]
            return [`### ${index + 1}. ${hunk.file} (${hunkLines(hunk)})`, `Motivo do Sentinela: ${hunk.reason ?? "—"} · ${inPlanLabel(hunk.inPlan)}`, `Decisão do dono: ${label}${answer.text ? ` — ${answer.text}` : ""}`, ...body].join("\n")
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
        .map((hunk) => ({ file: hunk.file, lines: hunkLines(hunk), score: hunk.score ?? 0, reason: hunk.reason, deviation: hunk.cls === "deviation" || hunk.cls === "carried", approved: hunk.cls === "carried" || hunk.answer?.answer === "keep", explanation: hunk.explanation ?? null }))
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
