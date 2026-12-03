import type { DecisionCounts, DeviationCounts, PlanDecision, PlanItem, ReviewCoverage, ReviewHunk, TriageCoverage } from "./types"

/**
 * Progresso das decisões e dos desvios (OPE-232), a mesma regra na tela e na guarda do servidor. Módulo puro.
 *
 * D8 (dono, 01/12/2026): a recomendada pré-selecionada JÁ conta como decidida; só ficam pendentes as decisões
 * sem recomendada (resposta livre) que o dono ainda não respondeu.
 * D7 (dono, 01/12/2026): Implementar só com todas respondidas e iguais ao que o plano adotou.
 */

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((value) => b.includes(value))

/** A resposta difere do que o plano adotou (vai ao planejador por "Aplicar decisões e revisar o plano"). */
export function answerDiffers(decision: PlanDecision): boolean {
    const answer = decision.answer
    if (!answer) return false
    if (answer.otherText || answer.freeText) return true
    return !sameSet(answer.optionIds, decision.recommendedIds)
}

export function isDecided(decision: PlanDecision): boolean {
    return decision.answer !== null
}

/** Decisões que contam (as reaproveitadas de outra versão não voltam a ser perguntadas nem aplicadas). */
export const openDecisions = (items: readonly PlanItem[]): PlanDecision[] => items.flatMap((item) => (item.decision && item.decision.status !== "reused" ? [item.decision] : []))

export function decisionCounts(items: readonly PlanItem[]): DecisionCounts {
    const decisions = openDecisions(items)
    const decided = decisions.filter(isDecided).length
    return { total: decisions.length, decided, pending: decisions.length - decided, differs: decisions.filter(answerDiffers).length }
}

/** Motivo pelo qual não dá para implementar (`null` = pode). Sem triagem concluída, nada bloqueia. */
export function implementBlock(counts: DecisionCounts | null): { code: "SENTINEL_DECISIONS_PENDING" | "SENTINEL_DECISIONS_CHANGED"; message: string } | null {
    if (!counts) return null
    if (counts.pending > 0) return { code: "SENTINEL_DECISIONS_PENDING", message: `O Agente Sentinela pede ${counts.pending} decisão(ões) no plano: responda antes de implementar` }
    if (counts.differs > 0) return { code: "SENTINEL_DECISIONS_CHANGED", message: `${counts.differs} resposta(s) mudam o plano: use "Aplicar decisões e revisar o plano"` }
    return null
}

export const canImplement = (counts: DecisionCounts | null) => implementBlock(counts) === null
/** "Aplicar decisões e revisar o plano": todas respondidas e ao menos uma diferente. */
export const canApply = (counts: DecisionCounts | null) => Boolean(counts && counts.pending === 0 && counts.differs > 0)

export const deviationsOf = (hunks: readonly ReviewHunk[]) => hunks.filter((hunk) => hunk.cls === "deviation")

export function deviationCounts(hunks: readonly ReviewHunk[]): DeviationCounts {
    const deviations = deviationsOf(hunks)
    return {
        hunks: hunks.length,
        deviations: deviations.length,
        flagged: hunks.filter((hunk) => hunk.cls === "flag").length,
        pending: deviations.filter((hunk) => !hunk.answer).length,
        kept: deviations.filter((hunk) => hunk.answer?.answer === "keep").length,
        changed: deviations.filter((hunk) => hunk.answer && hunk.answer.answer !== "keep").length,
    }
}

/**
 * D10 (dono, 01/12/2026): "Aprovar e seguir" só quando nenhum desvio pede mudança (os pendentes viram "Manter"
 * ao aprovar todos); "Enviar decisões ao planejador" quando todos estão respondidos e algum pede mudança.
 */
export const canApproveDeviations = (counts: DeviationCounts) => counts.changed === 0
export const canReplanDeviations = (counts: DeviationCounts) => counts.pending === 0 && counts.changed > 0

/**
 * Aviso do que ficou fora da avaliação (revisão adversária da OPE-232, F4): itens descartados ou cortados e
 * itens/trechos sem nota nunca somem em silêncio. `null` quando tudo foi avaliado.
 */
export function triageCoverageNote(coverage: Pick<TriageCoverage, "discarded" | "cut" | "unscored">): string | null {
    const parts = [
        coverage.unscored ? `${coverage.unscored} item(ns) sem nota` : null,
        coverage.discarded ? `${coverage.discarded} item(ns) do redator descartado(s) (trecho fora do plano)` : null,
        coverage.cut ? `${coverage.cut} item(ns) além do limite` : null,
    ].filter(Boolean)
    return parts.length ? `Não avaliados: ${parts.join(", ")}.` : null
}

export function reviewCoverageNote(coverage: Pick<ReviewCoverage, "unscored"> & Partial<Pick<ReviewCoverage, "unreadableFiles">>, truncated: boolean): string | null {
    const unreadable = coverage.unreadableFiles?.length ?? 0
    const parts = [
        coverage.unscored ? `${coverage.unscored} trecho(s) do diff sem nota` : null,
        unreadable ? `${unreadable} arquivo(s) do diff não lido(s)` : null,
        truncated ? "diff acima do limite (trechos agrupados por arquivo)" : null,
    ].filter(Boolean)
    return parts.length ? `Não avaliados: ${parts.join(", ")}.` : null
}

/**
 * Desvios que o redator não explicou (OPE-238): o card desses mostra só o motivo da nota — o código saiu da mesa
 * (OPE-249, P4). `null` quando todos foram explicados.
 */
export const explanationMissingNote = (missing: number): string | null => (missing > 0 ? `O redator não explicou ${missing} desvio(s); esses cards mostram só o motivo da nota.` : null)

/** Resumo de uma conferência para o card curto da Saída da IA (OPE-249): só contagens, nunca os trechos. */
export interface DeviationSummary {
    /** Trechos com nota. */
    evaluated: number
    deviations: number
    /** Desvios que o dono manteve ("Manter a mudança", inclusive pelo "Aprovar e seguir"). */
    approved: number
    /** Desvios com resposta que pede mudança (Reverter ou Outra resposta). */
    changed: number
    /** Desvios ainda sem resposta. */
    pending: number
    /** Maior nota entre os trechos (`null` sem nota). */
    topScore: number | null
}

export function deviationSummary(hunks: readonly ReviewHunk[]): DeviationSummary {
    const counts = deviationCounts(hunks)
    const scores = hunks.flatMap((hunk) => (hunk.score === null ? [] : [hunk.score]))
    return { evaluated: scores.length, deviations: counts.deviations, approved: counts.kept, changed: counts.changed, pending: counts.pending, topScore: scores.length ? Math.max(...scores) : null }
}

const PATH_REASON = /^Caminho que sempre exige o dono \(.*?\)(?= · |$)/

const FILE_EXT = "(?:tsx?|jsx?|mjs|cjs|json|ya?ml|md|mdx|css|scss|html|py|go|rs|sh|sql|env|toml|lock|txt)"
const PATH_CHAR = "[\\w.@\\[\\]*-]"
/** Linha anexada ao arquivo: ":42", ":42:5", "#L42", "#L10-L20". */
const LINE_SUFFIX = "(?::\\d+(?::\\d+)?|#L\\d+(?:-L?\\d+)?)?"
/**
 * Só arquivos (com extensão conhecida), com ou sem pastas e com a linha anexada. Sem extensão não é tratado como
 * arquivo: rotas como "/api/v1/whoami" e "e/ou" ficam (revisão adversária, rodada 3).
 */
const PATH_RE = new RegExp(`(?:\\.{0,2}\\/)?(?:${PATH_CHAR}+\\/)*[\\w@\\[\\]*-]${PATH_CHAR}*?\\.${FILE_EXT}\\b${LINE_SUFFIX}`, "g")
/**
 * Caminho relativo SEM extensão com a linha anexada ("plugin-sdk/template/gitignore:3") também é arquivo: rota HTTP não
 * leva ":3" nem "#L3" e costuma começar com "/" ("GET /api/v1/whoami"), que fica (revisão adversária, rodada 4).
 */
const NOEXT_LINE_RE = new RegExp(`(?<![\\w/.-])(?:\\.{1,2}\\/)?(?:${PATH_CHAR}+\\/)+${PATH_CHAR}+(?::\\d+(?::\\d+)?|#L\\d+(?:-L?\\d+)?)`, "g")
/** Referências a linhas: "linha 42", "linhas 10–20", "L399–464". */
const LINE_RE = [/,?\s*\blinhas?\s+\d+(?:\s*(?:[–-]|a|até|e)\s*\d+)?/gi, /,?\s*\bL\d+(?:\s*[–-]\s*L?\d+)?\b/g]

const escapeRe = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/**
 * Os arquivos da rodada (inclusive sem extensão, ex.: "Dockerfile"), pelo caminho e pelo nome. O nome solto só entra
 * quando parece nome de arquivo (tem ponto ou começa com maiúscula); o nome minúsculo sem extensão ("gitignore") só
 * com a linha anexada ("gitignore:3"): "Muda o template do e-mail" não vira "um arquivo" (revisão adversária, rodada 5).
 */
function literalFileRes(files: readonly string[]): RegExp[] {
    const names = new Map<string, boolean>()
    for (const file of files) {
        if (!file) continue
        names.set(file, false)
        const base = file.split("/").at(-1)!
        if (names.has(base)) continue
        // `true`: só vale com a linha anexada.
        names.set(base, !(base.includes(".") || /^[A-Z]/.test(base)))
    }
    const lineRequired = LINE_SUFFIX.slice(0, -1)
    return [...names]
        .sort(([a], [b]) => b.length - a.length)
        .map(([name, needsLine]) => new RegExp(`(?<![\\w/.-])(?:\\.{0,2}\\/)?${escapeRe(name)}${needsLine ? lineRequired : LINE_SUFFIX}(?![\\w-])`, "g"))
}

/**
 * Motivo da nota como o dono lê na mesa (OPE-249: o dono não revisa por arquivo/linha). O motivo gravado de um trecho
 * forçado por caminho cita a regra ("Caminho que sempre exige o dono (<glob>)", `evaluateHunks`) e o do modelo pode
 * citar o arquivo e as linhas que recebeu: a tela tira a regra, as linhas e troca os arquivos (os da rodada, `files`;
 * os com extensão; e os sem extensão com a linha anexada) por "um arquivo". Rotas HTTP ficam. O gravado não muda (a tabela do PR e o
 * planejador continuam com ele).
 */
export function ownerFacingReason(reason: string | null, files: readonly string[] = []): string | null {
    if (!reason) return reason
    let text = reason.replace(PATH_REASON, "Caminho que sempre exige o dono")
    for (const re of literalFileRes(files)) text = text.replace(re, "um arquivo")
    // Nomes de tecnologia ("Next.js", "Node.js") não são arquivos. Os arquivos saem antes das linhas soltas, para a
    // linha anexada ("#L10-L20", ":42") sair junto com o arquivo.
    text = text.replace(PATH_RE, (match) => (/^[A-Z][a-z]+\.js$/.test(match) ? match : "um arquivo"))
    text = text.replace(NOEXT_LINE_RE, "um arquivo")
    for (const re of LINE_RE) text = text.replace(re, "")
    return text
        .replace(/\(\s*\)/g, "")
        .replace(/\s+([,.;:)])/g, "$1")
        .replace(/,\s*,/g, ",")
        .replace(/\s{2,}/g, " ")
        .trim()
}

/**
 * Trechos que ficaram sem avaliar, numa frase sem nome de arquivo (OPE-249: o dono não revisa por arquivo/linha).
 * `null` quando nada ficou de fora.
 */
export function unreviewedSentence(unscored: number, unreadableFiles: number): string | null {
    const parts = [unscored ? `${unscored} trecho(s) ficaram sem nota` : null, unreadableFiles ? `${unreadableFiles} arquivo(s) não puderam ser lidos` : null].filter(Boolean)
    return parts.length ? `${parts.join(" e ")}; confira no PR.` : null
}

/** Junta os avisos da conferência (o que ficou sem avaliar e sem explicação) numa linha só. */
export const joinNotes = (...notes: readonly (string | null)[]): string | null => notes.filter(Boolean).join(" ") || null
