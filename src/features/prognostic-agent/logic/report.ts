import type { z } from "zod"
import { MIN_COVERAGE, MIN_SAMPLE_COMPARE } from "@/features/observability/constants"
import { CONFIDENCES, type Confidence } from "../constants"
import { reportFindingSchema, reportProposalSchema, reportShellSchema, type ReportFindingInput } from "../schemas"
import type { FactDto, FindingDto, ProposalDraft, ReportDto } from "../types"
import { unsupportedNumbers } from "./numbers"

/**
 * Valida o texto devolvido pelo agente. Estrutura, referências, números e escopo são conferidos aqui; o que não passa é
 * devolvido como problema (para a única correção) e, se persistir, sai do relatório e é contado.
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
export function confidenceLimit(facts: readonly FactDto[]): { limit: Confidence; reason: string | null } {
    const sample = ({ metric, value, denominator }: FactDto) => denominator ?? (metric === "usage" ? value : null)
    const samples = facts.flatMap((fact) => sample(fact) ?? [])
    if (samples.length > 0 && Math.max(...samples) < MIN_SAMPLE_COMPARE) return { limit: "low", reason: `Confiança reduzida: menos de ${MIN_SAMPLE_COMPARE} medições.` }
    if (facts.some(({ coverage }) => coverage.ratio !== null && coverage.ratio < MIN_COVERAGE)) return { limit: "medium", reason: "Confiança reduzida: a coleta do período está incompleta." }
    if (!facts.some(({ verdict }) => verdict === "worse" || verdict === "better")) return { limit: "medium", reason: "Confiança reduzida: nenhuma comparação conclusiva entre os fatos citados." }
    return { limit: "high", reason: null }
}

/** Identidade de uma sugestão: tipo, alvo e título, sem acento, caixa ou pontuação. */
export function proposalFingerprint({ type, taskId, title }: Pick<ProposalDraft, "type" | "taskId" | "title">): string {
    const words = title.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
    return `${type}|${taskId ?? "epic"}|${words}`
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
    const cited = [...new Set([...input.facts, ...input.counterEvidence.flatMap(({ facts }) => facts)])]
    const unknown = cited.filter((id) => !factById.has(id))
    if (unknown.length > 0) problems.push(`${name}: os fatos ${unknown.join(", ")} não existem nesta análise.`)
    const delivery = input.delivery ? scope.deliveries.find(({ code }) => code.toLowerCase() === input.delivery?.toLowerCase()) : null
    if (input.delivery && !delivery) problems.push(`${name}: a entrega ${input.delivery} não faz parte desta análise.`)
    const own = input.facts.flatMap((id) => factById.get(id) ?? [])
    const all = cited.flatMap((id) => factById.get(id) ?? [])
    const texts = [input.title, input.impact, input.statement, input.confidenceReason, ...input.hypotheses, ...input.counterEvidence.map(({ text }) => text)]
    const invented = [...new Set(texts.flatMap((text) => unsupportedNumbers(text, all)))]
    if (invented.length > 0) problems.push(`${name}: os números ${invented.join(", ")} não aparecem nos fatos citados.`)
    if (problems.length > 0) return { finding: null, problems }

    const adjustments: string[] = []
    // Só um fato da própria entrega sustenta a atribuição: sinal compartilhado ou sem vínculo fica no épico.
    const attributed = delivery && own.some(({ taskId }) => taskId === delivery.taskId) ? delivery : null
    if (delivery && !attributed) adjustments.push(`Atribuído ao épico: nenhum fato citado pertence só a ${delivery.code}.`)
    const { limit, reason } = confidenceLimit(own)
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
            statement: input.statement,
            facts: [...new Set(input.facts)],
            hypotheses: input.hypotheses,
            counterEvidence: input.counterEvidence.map(({ text, facts }) => ({ text, facts: [...new Set(facts)] })),
        },
    }
}

/** Resumo do Opex quando o do agente cita números sem base. */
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
    const citedFacts = [...new Set(findings.flatMap((finding) => [...finding.facts, ...finding.counterEvidence.flatMap(({ facts }) => facts)]))].flatMap((id) => factById.get(id) ?? [])

    let discardedProposals = 0
    const proposals: ProposalDraft[] = []
    const seen = new Set<string>()
    shell.data.proposals.forEach((raw, index) => {
        const name = `Proposta ${index + 1}`
        const reject = (problems: string[]) => {
            discardedProposals++
            reasons.push(...problems)
        }
        const parsed = reportProposalSchema.safeParse(raw)
        if (!parsed.success) return reject(issuesOf(parsed.error).map((issue) => `${name}: ${issue}`))
        const origins = parsed.data.findings.flatMap((position) => byPosition.get(`A${position}`) ?? [])
        if (origins.length === 0) return reject([`${name}: nenhum achado de origem é válido.`])
        const facts = origins.flatMap(({ facts: ids }) => ids.flatMap((id) => factById.get(id) ?? []))
        // Resultado esperado e reavaliação podem trazer metas: não são medições.
        const invented = [...new Set([parsed.data.title, parsed.data.impact].flatMap((value) => unsupportedNumbers(value, facts)))]
        if (invented.length > 0) return reject([`${name}: os números ${invented.join(", ")} não aparecem nos fatos dos achados de origem.`])
        const targets = new Set(origins.map(({ taskId }) => taskId))
        const [origin] = origins
        const single = targets.size === 1 ? origin : null
        const { findings: _positions, ...fields } = parsed.data
        const draft = { ...fields, taskId: single?.taskId ?? null, code: single?.code ?? null, findings: origins.map(({ id }) => id) }
        const fingerprint = proposalFingerprint(draft)
        if (seen.has(fingerprint)) return
        seen.add(fingerprint)
        proposals.push({ ...draft, fingerprint })
    })

    const summaryProblems = unsupportedNumbers(shell.data.summary, [...citedFacts, ...countsAsFacts(findings, proposals)])
    if (summaryProblems.length > 0) reasons.push(`Resumo: os números ${summaryProblems.join(", ")} não aparecem nos fatos citados pelos achados.`)
    const limitations = shell.data.limitations.filter((item) => unsupportedNumbers(item, scope.facts).length === 0)
    if (limitations.length < shell.data.limitations.length) reasons.push("Limitações: há números que não aparecem nos fatos.")

    return {
        report: {
            summary: summaryProblems.length > 0 ? fallbackSummary(findings) : shell.data.summary,
            findings,
            limitations,
            discarded: { findings: checked.length - findings.length, proposals: discardedProposals, reasons: reasons.slice(0, 30) },
        },
        proposals,
        problems: reasons,
    }
}

/** Contar achados e propostas no resumo é legítimo: não são medições. */
function countsAsFacts(findings: readonly FindingDto[], proposals: readonly ProposalDraft[]): FactDto[] {
    const problems = findings.filter(({ kind }) => kind === "problem").length
    return [findings.length, problems, findings.length - problems, proposals.length].map(
        (value): FactDto => ({ id: "", key: "", metric: "usage", label: "", value, unit: "ocorrências", denominator: null, reference: null, verdict: null, projectId: "", environment: "production", layer: null, operation: null, taskId: null, window: { from: "", to: "" }, coverage: { state: "unknown", ratio: null }, sampling: null, approximate: false, source: "mongodb", gaps: [], evidenceId: "", query: "overview", view: { tab: "geral", from: "", to: "", releases: [], features: [], operations: [], tasks: [], epics: [], versions: null, kind: null }, collectedAt: "" }),
    )
}

/** Nada aproveitável: todo achado apresentado foi recusado. */
export const isUnusable = ({ report }: ReportCheck) => report === null || (report.findings.length === 0 && report.discarded.findings > 0)
