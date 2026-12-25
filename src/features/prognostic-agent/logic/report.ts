import type { z } from "zod"
import { MIN_COVERAGE, MIN_SAMPLE_COMPARE } from "@/features/observability/constants"
import { CATEGORY_LABELS, CATEGORY_METRICS, CONFIDENCES, type Confidence, type FactReading, type FindingKind } from "../constants"
import { proposalBriefSchema, reportFindingSchema, reportProposalBaseSchema, reportShellSchema, type ReportFindingInput } from "../schemas"
import type { FactDto, FindingDto, ProposalDraft, ReportDto } from "../types"
import { claimText, directionOf } from "./facts"
import { writtenDirections, writtenMeasures } from "./numbers"

/**
 * Valida o texto devolvido pelo agente. Estrutura, referências, leitura de cada fato e escopo são conferidos aqui, e as frases
 * com medidas são escritas pelo Opex; o que não passa é devolvido como problema (para a única correção) e, se persistir, sai
 * do relatório e é contado.
 */

export interface ReportScope {
    deliveries: readonly { taskId: string; code: string }[]
    facts: readonly FactDto[]
}

export interface ReportCheck {
    report: ReportDto | null
    proposals: ProposalDraft[]
    /** Lista curta, em pt-BR, enviada ao agente na correção. */
    problems: string[]
}

const issuesOf = (error: z.ZodError) => error.issues.slice(0, 6).map(({ path, message }) => `${path.join(".") || "relatório"}: ${message}`)

/** O último objeto JSON do texto: o agente pode escrever algo antes ou usar bloco de código. */
export function extractJson(text: string): unknown {
    const blocks = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)].map(([, body]) => body).reverse()
    const first = text.indexOf("{")
    const last = text.lastIndexOf("}")
    for (const candidate of [...blocks, text, ...(first >= 0 && last > first ? [text.slice(first, last + 1)] : [])]) {
        try {
            const value: unknown = JSON.parse(candidate.trim())
            if (value && typeof value === "object" && !Array.isArray(value)) return value
        } catch {
            // Tenta o próximo trecho.
        }
    }
    return null
}

const lowest = (a: Confidence, b: Confidence) => CONFIDENCES[Math.min(CONFIDENCES.indexOf(a), CONFIDENCES.indexOf(b))]

/** Maior confiança que os fatos citados sustentam. */
export function confidenceLimit(facts: readonly FactDto[], kind: FindingKind): { limit: Confidence; reason: string | null } {
    const sample = ({ metric, value, denominator }: FactDto) => denominator ?? (metric === "usage" ? value : null)
    const samples = facts.flatMap((fact) => sample(fact) ?? [])
    if (samples.length > 0 && Math.max(...samples) < MIN_SAMPLE_COMPARE) return { limit: "low", reason: `Confiança reduzida: menos de ${MIN_SAMPLE_COMPARE} medições.` }
    if (facts.some(({ coverage }) => coverage.ratio !== null && coverage.ratio < MIN_COVERAGE)) return { limit: "medium", reason: "Confiança reduzida: a coleta do período está incompleta." }
    if (!facts.some(({ verdict }) => verdict === "worse" || (verdict === "better" && kind === "opportunity"))) return { limit: "medium", reason: "Confiança reduzida: nenhuma comparação conclusiva dos fatos citados sustenta o achado." }
    return { limit: "high", reason: null }
}

/** Identidade de uma sugestão: tipo, alvo e título, sem acento, caixa ou pontuação. */
export function proposalFingerprint({ type, taskId, title }: Pick<ProposalDraft, "type" | "taskId" | "title">): string {
    const words = title.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
    return `${type}|${taskId ?? "epic"}|${words}`
}

const READING_LABELS: Record<FactReading, string> = { value: "o valor", up: "que subiu", down: "que desceu" }
const LOWER_IS_BETTER: readonly FactDto["metric"][] = ["error_rate", "average", "p50", "p95", "occurrences"]
const improved = (fact: FactDto) => fact.verdict === "better" || (LOWER_IS_BETTER.includes(fact.metric) && fact.verdict !== "worse" && directionOf(fact) === "down")

/** Cada fato é usado pelo que ele mede, no sentido em que mudou. */
function claimProblems(input: ReportFindingInput, own: readonly FactDto[], factById: ReadonlyMap<string, FactDto>): string[] {
    const problems = input.facts.flatMap(({ id, reading }) => {
        const fact = factById.get(id)
        // Sem medição não há o que afirmar: nem queda, nem falta de uso, nem mudança na saúde da entrega.
        if (fact?.value === null) return [`o fato ${id} não tem medição e não sustenta um achado; a falta de coleta vai em \`limitations\`.`]
        if (!fact || reading === "value" || directionOf(fact) === reading) return []
        const actual = directionOf(fact)
        return [`o fato ${id} não mostra ${READING_LABELS[reading]}: ${actual ? `ele mostra ${READING_LABELS[actual]}` : "sem referência equivalente ou sem mudança, a leitura é `value`"}.`]
    })
    const metrics = CATEGORY_METRICS[input.category]
    if (own.length > 0 && metrics && !own.some(({ metric }) => metrics.includes(metric))) problems.push(`nenhum fato citado mede ${CATEGORY_LABELS[input.category]}.`)
    if (input.kind === "problem" && own.length > 0 && own.every(improved)) problems.push("os fatos citados mostram melhora e não sustentam um problema.")
    const directions = new Set(input.facts.map(({ reading }) => reading))
    if ([input.title, input.impact, input.confidenceReason].flatMap(writtenDirections).some((direction) => !directions.has(direction))) problems.push("o título, o impacto ou o motivo da confiança afirma uma mudança que nenhum fato citado mostra.")
    const contradicted = input.counterEvidence.some(({ text, facts }) => {
        const shown = facts.flatMap((id) => factById.get(id) ?? []).map(directionOf)
        return writtenDirections(text).some((direction) => !shown.includes(direction))
    })
    if (contradicted) problems.push("a evidência contrária afirma uma mudança que os fatos dela não mostram.")
    return problems
}

interface CheckedFinding {
    finding: FindingDto | null
    problems: string[]
}

function checkFinding(raw: unknown, position: number, scope: ReportScope, factById: ReadonlyMap<string, FactDto>): CheckedFinding {
    const name = `Achado ${position}`
    const parsed = reportFindingSchema.safeParse(raw)
    if (!parsed.success) return { finding: null, problems: issuesOf(parsed.error).map((issue) => `${name}: ${issue}`) }
    const input: ReportFindingInput = parsed.data
    const problems: string[] = []
    const ids = [...new Set(input.facts.map(({ id }) => id))]
    const cited = [...new Set([...ids, ...input.counterEvidence.flatMap(({ facts }) => facts)])]
    const unknown = cited.filter((id) => !factById.has(id))
    if (unknown.length > 0) problems.push(`${name}: os fatos ${unknown.join(", ")} não existem nesta análise.`)
    const delivery = input.delivery ? scope.deliveries.find(({ code }) => code.toLowerCase() === input.delivery?.toLowerCase()) : null
    if (input.delivery && !delivery) problems.push(`${name}: a entrega ${input.delivery} não faz parte desta análise.`)
    const own = ids.flatMap((id) => factById.get(id) ?? [])
    problems.push(...claimProblems(input, own, factById).map((problem) => `${name}: ${problem}`))
    const texts = [input.title, input.impact, input.confidenceReason, ...input.hypotheses, ...input.counterEvidence.map(({ text }) => text)]
    const measures = [...new Set(texts.flatMap(writtenMeasures))]
    if (measures.length > 0) problems.push(`${name}: tire dos textos as medidas ${measures.join(", ")}; o Opex escreve os valores dos fatos citados.`)
    if (problems.length > 0) return { finding: null, problems }

    const adjustments: string[] = []
    // Todos os fatos do achado precisam ser da entrega: sinal compartilhado, de outra ou sem vínculo leva o achado ao épico.
    const attributed = delivery && own.every(({ taskId }) => taskId === delivery.taskId) ? delivery : null
    if (delivery && !attributed) adjustments.push(`Atribuído ao épico: há fatos citados que não pertencem só a ${delivery.code}.`)
    const { limit, reason } = confidenceLimit(own, input.kind)
    const confidence = lowest(input.confidence, limit)
    if (confidence !== input.confidence && reason) adjustments.push(reason)
    return {
        problems: [],
        finding: {
            id: `A${position}`,
            title: input.title,
            kind: input.kind,
            category: input.category,
            severity: input.severity,
            confidence,
            confidenceReason: input.confidenceReason,
            adjustments,
            taskId: attributed?.taskId ?? null,
            code: attributed?.code ?? null,
            impact: input.impact,
            statements: [...new Set(input.facts.map(({ id, reading }) => claimText(factById.get(id)!, reading)))],
            facts: ids,
            hypotheses: input.hypotheses,
            counterEvidence: input.counterEvidence.map(({ text, facts }) => ({ text, facts: [...new Set(facts)] })),
        },
    }
}

/** Resumo do Opex quando o do agente traz medidas ou uma mudança que os achados não mostram. */
function fallbackSummary(findings: readonly FindingDto[]): string {
    if (findings.length === 0) return "A análise terminou sem nenhum achado. As limitações abaixo dizem o que não pôde ser avaliado."
    const problems = findings.filter(({ kind }) => kind === "problem").length
    const opportunities = findings.length - problems
    return `A análise registrou ${problems} ${problems === 1 ? "problema" : "problemas"} e ${opportunities} ${opportunities === 1 ? "oportunidade" : "oportunidades"}. Os detalhes estão nos achados.`
}

export function checkReport(text: string, scope: ReportScope): ReportCheck {
    const json = extractJson(text)
    if (json === null) return { report: null, proposals: [], problems: ["A resposta não contém um objeto JSON válido."] }
    const shell = reportShellSchema.safeParse(json)
    if (!shell.success) return { report: null, proposals: [], problems: issuesOf(shell.error) }

    const factById = new Map(scope.facts.map((fact) => [fact.id, fact]))
    const checked = shell.data.findings.map((raw, index) => checkFinding(raw, index + 1, scope, factById))
    const findings = checked.flatMap(({ finding }) => finding ?? [])
    const byPosition = new Map(findings.map((finding) => [finding.id, finding]))
    const reasons = checked.flatMap(({ problems }) => problems)

    let discardedProposals = 0
    const proposals: ProposalDraft[] = []
    const seen = new Set<string>()
    shell.data.proposals.forEach((raw, index) => {
        const name = `Proposta ${index + 1}`
        const reject = (problems: string[]) => {
            discardedProposals++
            reasons.push(...problems)
        }
        const parsed = reportProposalBaseSchema.safeParse(raw)
        if (!parsed.success) return reject(issuesOf(parsed.error).map((issue) => `${name}: ${issue}`))
        const origins = parsed.data.findings.flatMap((position) => byPosition.get(`A${position}`) ?? [])
        if (origins.length === 0) return reject([`${name}: nenhum achado de origem é válido.`])
        // Resultado esperado e reavaliação podem trazer metas: não são medições.
        const measures = [...new Set([parsed.data.title, parsed.data.impact, parsed.data.risk].flatMap(writtenMeasures))]
        if (measures.length > 0) return reject([`${name}: tire do título, do impacto e do risco as medidas ${measures.join(", ")}.`])
        const targets = new Set(origins.map(({ taskId }) => taskId))
        const [origin] = origins
        const single = targets.size === 1 ? origin : null
        const { findings: _positions, ...fields } = parsed.data
        const draft = { ...fields, taskId: single?.taskId ?? null, code: single?.code ?? null, findings: origins.map(({ id }) => id) }
        const fingerprint = proposalFingerprint(draft)
        if (seen.has(fingerprint)) return
        seen.add(fingerprint)
        const brief = proposalBriefSchema.safeParse((raw as { brief?: unknown }).brief)
        // Sem o detalhamento a sugestão continua valendo: o agente corrige uma vez e, se não vier, o dono completa.
        if (!brief.success) reasons.push(...issuesOf(brief.error).map((issue) => `${name}: brief, ${issue}`))
        proposals.push({ ...draft, brief: brief.data ?? null, fingerprint })
    })

    const shown = new Set(findings.flatMap(({ facts }) => facts.flatMap((id) => directionOf(factById.get(id)!) ?? [])))
    const summaryMeasures = writtenMeasures(shell.data.summary)
    const summaryTurned = writtenDirections(shell.data.summary).some((direction) => !shown.has(direction))
    if (summaryMeasures.length > 0) reasons.push(`Resumo: tire as medidas ${summaryMeasures.join(", ")}.`)
    if (summaryTurned) reasons.push("Resumo: afirma uma mudança que nenhum achado mostra.")
    const limitations = shell.data.limitations.filter((item) => writtenMeasures(item).length === 0)
    if (limitations.length < shell.data.limitations.length) reasons.push("Limitações: tire as medidas dos textos.")

    return {
        report: {
            summary: summaryMeasures.length > 0 || summaryTurned ? fallbackSummary(findings) : shell.data.summary,
            findings,
            limitations,
            discarded: { findings: checked.length - findings.length, proposals: discardedProposals, reasons: reasons.slice(0, 30) },
        },
        proposals,
        problems: reasons,
    }
}

/** Nada aproveitável: todo achado apresentado foi recusado. */
export const isUnusable = ({ report }: ReportCheck) => report === null || (report.findings.length === 0 && report.discarded.findings > 0)
