import type { CompareDto, ComparisonRowDto, ObservabilityEnvelope, OperationsDto, StatsDto } from "@/features/observability/types"
import { DEFAULT_PROGNOSTIC_SETTINGS, type PrognosticSettings, type ReportFindingInput, type ReportProposalInput } from "@/features/prognostic-agent/schemas"
import type { DeliveryScopeDto, EvidenceCheckDto, FactDto, FactView, FindingDto, LinkCandidateDto, ReportDto } from "@/features/prognostic-agent/types"
import { memoryModel, type Doc, type MemoryModel } from "./memory-model"

/** Banco em memória e medições de exemplo dos testes do Agente Prognóstico (OPE-277). */

const duplicate = () => Object.assign(new Error("E11000 duplicate key"), { code: 11000 })

/** Coleção com índices únicos: valor ausente não entra no índice, como nos índices parciais do modelo. */
function uniqueModel(indexes: readonly (readonly string[])[]) {
    const model = memoryModel()
    const clash = (doc: Doc) => indexes.some((fields) => fields.every((field) => doc[field] != null) && model.docs.some((other) => fields.every((field) => other[field] === doc[field])))
    const { create, insertMany } = model
    return {
        ...model,
        create: async (doc: Doc) => {
            if (clash(doc)) throw duplicate()
            return create(doc)
        },
        insertMany: async (docs: Doc[]) => {
            if (docs.some(clash)) throw duplicate()
            return insertMany(docs)
        },
    }
}

/** Valores padrão do esquema ao criar por `upsert`, como o Mongoose faz. */
function withDefaults(model: MemoryModel, defaults: Doc): MemoryModel {
    return {
        ...model,
        updateOne: async (filter, update, options) => {
            const result = await model.updateOne(filter, update, options)
            const created = result.upsertedCount ? model.docs.at(-1)! : null
            if (created) Object.assign(created, { ...structuredClone(defaults), ...created })
            return result
        },
    }
}

export const prognosticDb = {
    runs: uniqueModel([["key"], ["activeEpicId"], ["activeSlot"], ["retryOf"]]),
    evidence: uniqueModel([
        ["runId", "seq"],
        ["runId", "key"],
    ]),
    health: memoryModel(),
    proposals: memoryModel(),
    settings: memoryModel(),
}

export const prognosticModels = () => ({
    PrognosticRun: prognosticDb.runs,
    PrognosticEvidence: prognosticDb.evidence,
    PrognosticHealth: prognosticDb.health,
    PrognosticProposal: prognosticDb.proposals,
    PrognosticSettingsDoc: prognosticDb.settings,
})

/** Acompanhamento contínuo (OPE-279): um documento por épico, com o id dele como chave. */
export const monitorDb = { monitors: withDefaults(uniqueModel([["_id"]]), { billing: null, publicationsReadAt: null, wait: null, attempt: null, checkedAt: null, checks: [], claimToken: null, claimedUntil: null, notices: [] }), days: memoryModel() }
export const monitorModels = () => ({ PrognosticMonitor: monitorDb.monitors, PrognosticMonitorDay: monitorDb.days })

export function resetPrognostic(): void {
    for (const { docs } of [...Object.values(prognosticDb), ...Object.values(monitorDb)]) docs.length = 0
}

export const HOUR = 3_600_000
export const DAY = 24 * HOUR
export const objectId = (index: number) => index.toString(16).padStart(24, "a")
export const [EPIC, T1, T2] = [objectId(9), objectId(1), objectId(2)] as [string, string, string]

export const delivery = (change: Partial<DeliveryScopeDto> = {}): DeliveryScopeDto => ({
    taskId: T1,
    code: "OPE-1",
    title: "Lista de tarefas",
    order: 1,
    publishedAt: new Date(Date.now() - 60 * DAY).toISOString(),
    lastPublishedAt: new Date(Date.now() - 60 * DAY).toISOString(),
    releases: [{ id: "b1", label: "1.0.0" }],
    exposure: change.publishedAt === null ? [] : [{ from: change.publishedAt ?? new Date(Date.now() - 60 * DAY).toISOString(), to: new Date().toISOString() }],
    project: { id: "opex", name: "Opex" },
    selectable: true,
    reason: null,
    ...change,
})

export const link = (change: Partial<LinkCandidateDto> & { taskId?: string } = {}): LinkCandidateDto => {
    const { taskId = T1, ...fields } = change
    return {
        operation: "tasks.list.read",
        label: "Abrir a lista",
        feature: "tasks",
        task: { id: taskId, code: taskId === T1 ? "OPE-1" : "OPE-2", title: "Entrega", epicId: EPIC, epicCode: "OPE-9" },
        state: "confirmed",
        reason: null,
        releases: [],
        since: null,
        history: [],
        projectId: "opex",
        shared: false,
        ...fields,
    }
}

export const stats = (count: number, errors = 0, averageMs = 100): StatsDto => ({
    count,
    estimated: count,
    ok: count - errors,
    errors,
    cancelled: 0,
    unclassified: 0,
    attempts: count,
    errorRate: count > 0 ? errors / count : null,
    errorTypes: [],
    averageMs: count > 0 ? averageMs : null,
    p50: null,
    p95: null,
    sampling: count > 0 ? 1 : null,
})

export const row = (change: Partial<ComparisonRowDto> = {}): ComparisonRowDto => ({
    a: stats(1_000, 5),
    b: stats(1_000, 80),
    delta: { count: 0, countRatio: 0, errorRate: 0.075, averageMs: 0 },
    errorRateInterval: { low: 0.05, high: 0.1 },
    verdict: "worse",
    alerts: [],
    operation: "tasks.list.read",
    label: "Abrir a lista",
    feature: "tasks",
    featureLabel: "Tarefas",
    layer: "action",
    ...change,
})

export const compareEnvelope = ({ items = [row()], from = Date.now() - 7 * DAY, to = Date.now(), ratio = 1 as number | null, totals = [] as CompareDto["totals"] } = {}): ObservabilityEnvelope<CompareDto> => {
    const coverage = { state: "ok" as const, ratio }
    const [start, end, before] = [from, to, from - (to - from)].map((at) => new Date(at).toISOString()) as [string, string, string]
    return {
        evidenceId: "ev1",
        query: "compare",
        project: "opex",
        environment: "production",
        unit: { count: "medições", duration: "ms", rate: "fração de 0 a 1" },
        window: { from: start, to: end, timeZone: "America/Sao_Paulo", resolution: "hour" },
        sample: [],
        coverage,
        approximate: false,
        sources: [],
        gaps: [],
        generatedAt: end,
        data: { a: { label: "Período anterior", from: before, to: start, releaseId: null, coverage }, b: { label: "Período", from: start, to: end, releaseId: null, coverage }, totals, items },
    }
}

/** Leituras de exemplo: a linha dá o lado atual (`b`) e o anterior (`a`), conforme o período pedido. */
export const readsOf =
    (items: ComparisonRowDto[] = [row()]) =>
    async ({ query, operations, from, to }: { query: string; operations?: string[]; from: string; to: string }): Promise<unknown> => {
        const envelope = compareEnvelope({ items: operations ? items : [], from: Date.parse(from), to: Date.parse(to) })
        if (query === "compare") return envelope
        if (query !== "operations") return { ...envelope, query, data: { behavior: null } }
        const current = Date.parse(to) > Date.now() - 2 * HOUR
        const listed = items.map(({ operation, label, feature, featureLabel, layer, a, b }) => ({ operation, label, feature, featureLabel, layer, ...(current ? b : a) }))
        return { ...envelope, query, data: { items: listed, total: listed.length } } satisfies ObservabilityEnvelope<OperationsDto>
    }

export const view = (change: Partial<FactView> = {}): FactView => ({ tab: "operacoes", from: "2026-12-17T00:00:00.000Z", to: "2026-12-24T00:00:00.000Z", releases: [], features: [], operations: ["tasks.list.read"], tasks: [T1], epics: [], versions: null, kind: null, ...change })

/** 8% de erro em 1.000 medições, contra 0,5% antes. */
export const fact = (change: Partial<FactDto> = {}): FactDto => ({
    id: "F1",
    key: "k1",
    metric: "error_rate",
    label: "Taxa de erro: Abrir a lista",
    value: 0.08,
    unit: "fração",
    denominator: 1_000,
    reference: { label: "Período anterior", value: 0.005, denominator: 1_000, comparable: true, from: "2026-12-10T00:00:00.000Z", to: "2026-12-17T00:00:00.000Z", view: view({ from: "2026-12-10T00:00:00.000Z", to: "2026-12-17T00:00:00.000Z" }) },
    verdict: "worse",
    projectId: "opex",
    environment: "production",
    layer: "action",
    operation: "tasks.list.read",
    taskId: T1,
    window: { from: "2026-12-17T00:00:00.000Z", to: "2026-12-24T00:00:00.000Z" },
    coverage: { state: "ok", ratio: 1 },
    sampling: 1,
    approximate: false,
    source: "mongodb",
    gaps: [],
    evidenceId: "ev1",
    query: "operations",
    view: view(),
    collectedAt: "2026-12-24T00:00:00.000Z",
    ...change,
})

export const findingInput = (change: Partial<ReportFindingInput> = {}): ReportFindingInput => ({
    title: "Erros ao abrir a lista",
    kind: "problem",
    category: "reliability",
    delivery: "OPE-1",
    severity: "high",
    impact: "Quem abre a lista vê uma falha.",
    facts: [{ id: "F1", reading: "up" }],
    confidence: "high",
    confidenceReason: "Amostra grande e comparação conclusiva.",
    hypotheses: ["Consulta lenta no banco."],
    counterEvidence: [],
    ...change,
})

export const proposalInput = (change: Partial<ReportProposalInput> = {}): ReportProposalInput => ({
    title: "Corrigir a falha da lista",
    type: "fix",
    findings: [1],
    impact: "Menos falhas ao abrir a lista.",
    risk: "Baixo.",
    effort: "small",
    expectedResult: "Taxa de erro abaixo de 1%.",
    reassessment: "Repetir a análise 7 dias depois da publicação.",
    brief: { experience: ["A pessoa abre a lista e vê as tarefas."], rules: ["Manter a ordenação atual."], acceptance: ["A lista abre sem erro."], tests: ["Falha do banco mostra o aviso."], dependencies: [] },
    ...change,
})

export const reportText = ({ summary = "A lista passou a falhar mais.", findings = [findingInput()] as unknown[], proposals = [proposalInput()] as unknown[], limitations = [] as string[] } = {}) => JSON.stringify({ summary, findings, proposals, limitations })

export const check = (change: Partial<EvidenceCheckDto> = {}): EvidenceCheckDto => ({
    taskId: T1,
    code: "OPE-1",
    title: "Lista de tarefas",
    ready: true,
    publishedAt: "2026-11-01T00:00:00.000Z",
    hoursOnAir: 1_000,
    count: 1_000,
    coverage: { state: "ok", ratio: 1 },
    operations: [{ operation: "tasks.list.read", label: "Abrir a lista" }],
    missing: [],
    ...change,
})

export const finding = (change: Partial<FindingDto> = {}): FindingDto => ({ id: "A1", title: "Erros ao abrir a lista", kind: "problem", category: "reliability", severity: "high", confidence: "high", confidenceReason: "Amostra grande.", adjustments: [], taskId: T1, code: "OPE-1", impact: "Falha visível.", statements: ["Taxa de erro: subiu."], facts: ["F1"], hypotheses: [], counterEvidence: [], ...change })
export const report = (findings: FindingDto[], discarded = 0): ReportDto => ({ summary: "Resumo", findings, limitations: [], discarded: { findings: discarded, proposals: 0, reasons: [] } })

export const settings = (change: Partial<PrognosticSettings> = {}): PrognosticSettings => ({ ...structuredClone(DEFAULT_PROGNOSTIC_SETTINGS), opex: { provider: "gemini", model: "gemini-pro", variant: null }, opencode: { model: "anthropic/claude", variant: "high" }, ...change })
