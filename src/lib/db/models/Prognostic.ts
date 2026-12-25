import { Schema, model, models, type Model, type Types } from "mongoose"
import type { HealthResult, PrognosticEngine, ProposalStatus, RunStage, RunStatus } from "@/features/prognostic-agent/constants"
import type { PrognosticSettings } from "@/features/prognostic-agent/schemas"
import type { ConsumptionDto, DeliveryScopeDto, EvidenceCheckDto, FactDraft, FindingComparisonDto, FrozenConfigDto, HealthDecision, OperationBaseline, ProposalDraft, ProposalEditDto, ProposalOrigin, ReportDto, RunCostDto, RunStepDto, RunTriggerDto, UsageDto } from "@/features/prognostic-agent/types"

/** Coleções do Agente Prognóstico (OPE-277). Ver aicontext/modules/prognostic-agent.md. */

export interface PrognosticStage {
    id: RunStage
    startedAt: Date | null
    finishedAt: Date | null
    outcome: "ok" | "error" | "skipped" | null
}

export interface PrognosticResources {
    grantId: string | null
    mcpName: string | null
    sessionId: string | null
    /** Quando a criação da sessão foi pedida e a resposta ainda não chegou (ISO). */
    sessionRequestedAt: string | null
    /** Processo do host visto pela limpeza depois do pedido: só quando ele muda a criação não pode mais terminar. */
    sessionServer?: string | null
    directory: string | null
}

export interface IPrognosticRun {
    _id: Types.ObjectId
    /** Chave do clique: o pedido repetido devolve esta mesma análise. */
    key: string
    epicId: string
    /** Preenchido só enquanto a análise está ativa: o índice único impede duas no mesmo épico. */
    activeEpicId?: string | null
    /** Vaga ocupada entre as análises simultâneas, também só enquanto ativa. */
    activeSlot?: number | null
    status: RunStatus
    stage: RunStage
    message: string | null
    author: { id: string; name: string }
    appVersion: string
    /** Ausente nas análises anteriores à OPE-279: foram todas manuais. */
    trigger?: RunTriggerDto | null
    scope: { whole: boolean; deliveries: DeliveryScopeDto[]; excluded: { taskId: string; code: string; title: string; reason: string }[] }
    window: { from: Date; to: Date; previousFrom: Date }
    config: FrozenConfigDto
    consumption: ConsumptionDto
    stages: PrognosticStage[]
    steps: RunStepDto[]
    checks: EvidenceCheckDto[]
    /** Nível de cada operação avaliada, para as próximas análises compararem depois de a medição original expirar. */
    baseline?: OperationBaseline[]
    /** Correções reavaliadas nesta análise, calculadas antes da IA. */
    comparisons?: FindingComparisonDto[]
    report: ReportDto | null
    /** Sugestões validadas desta análise; a coleção de propostas junta as repetidas. */
    proposals: ProposalDraft[]
    health: HealthDecision[]
    usage: UsageDto
    /** Custo informado pelo OpenCode no host, somado por passo. */
    reportedUsd: number
    cost: RunCostDto
    /** Leituras já feitas pelo agente, contadas aqui porque o MCP atende em outra requisição. */
    reads: { read: number; code: number }
    /** Chamadas ao modelo: enviadas e com o consumo informado. */
    calls: { started: number; settled: number }
    retryOf: string | null
    /** Dono da execução: gravação de outra ativação não vale. */
    activationId: string
    heartbeatAt: Date
    /** Recursos temporários a remover, inclusive depois de uma queda do servidor. */
    resources: PrognosticResources
    /** Saúde, propostas e custo já aplicados: o que faltar depois de uma queda é refeito pela limpeza. */
    applied: boolean
    /** Última passada da limpeza, para as pendentes se revezarem. */
    sweptAt?: Date | null
    createdAt: Date
    startedAt: Date
    finishedAt: Date | null
}

const mixed = (fallback: unknown) => ({ type: Schema.Types.Mixed, default: () => structuredClone(fallback) })

const PrognosticRunSchema = new Schema<IPrognosticRun>(
    {
        key: { type: String, required: true },
        epicId: { type: String, required: true },
        activeEpicId: { type: String },
        activeSlot: { type: Number },
        status: { type: String, required: true },
        stage: { type: String, required: true },
        message: { type: String, default: null },
        author: { type: Schema.Types.Mixed, required: true },
        appVersion: { type: String, default: "" },
        trigger: { type: Schema.Types.Mixed, default: null },
        scope: { type: Schema.Types.Mixed, required: true },
        window: { type: new Schema({ from: Date, to: Date, previousFrom: Date }, { _id: false }), required: true },
        config: { type: Schema.Types.Mixed, required: true },
        consumption: { type: Schema.Types.Mixed, required: true },
        stages: mixed([]),
        steps: mixed([]),
        checks: mixed([]),
        baseline: mixed([]),
        comparisons: mixed([]),
        report: { type: Schema.Types.Mixed, default: null },
        proposals: mixed([]),
        health: mixed([]),
        usage: { type: Schema.Types.Mixed, required: true },
        reportedUsd: { type: Number, default: 0 },
        cost: { type: Schema.Types.Mixed, required: true },
        reads: mixed({ read: 0, code: 0 }),
        calls: mixed({ started: 0, settled: 0 }),
        retryOf: { type: String, default: null },
        activationId: { type: String, required: true },
        heartbeatAt: { type: Date, required: true },
        resources: { type: Schema.Types.Mixed, required: true },
        applied: { type: Boolean, default: false },
        sweptAt: { type: Date, default: null },
        createdAt: { type: Date, default: () => new Date() },
        startedAt: { type: Date, required: true },
        finishedAt: { type: Date, default: null },
    },
    { collection: "prognostic_runs", minimize: false },
)
PrognosticRunSchema.index({ key: 1 }, { unique: true })
// Vale também entre a prévia e a produção, que usam o mesmo banco.
PrognosticRunSchema.index({ activeEpicId: 1 }, { unique: true, partialFilterExpression: { activeEpicId: { $type: "string" } } })
PrognosticRunSchema.index({ activeSlot: 1 }, { unique: true, partialFilterExpression: { activeSlot: { $type: "number" } } })
PrognosticRunSchema.index({ epicId: 1, createdAt: -1 })
PrognosticRunSchema.index({ status: 1, heartbeatAt: 1 })
PrognosticRunSchema.index({ "trigger.kind": 1, createdAt: -1 })
PrognosticRunSchema.index({ createdAt: -1 })
// Uma análise tem no máximo uma nova tentativa, mesmo com dois pedidos ao mesmo tempo.
PrognosticRunSchema.index({ retryOf: 1 }, { unique: true, partialFilterExpression: { retryOf: { $type: "string" } } })

/** Cópia de cada medição lida: a evidência original da E05 expira. */
export interface IPrognosticEvidence extends FactDraft {
    _id: Types.ObjectId
    runId: string
    seq: number
    collectedAt: Date
}

const PrognosticEvidenceSchema = new Schema<IPrognosticEvidence>({ runId: { type: String, required: true }, key: { type: String, required: true }, seq: { type: Number, required: true }, collectedAt: { type: Date, required: true } }, { collection: "prognostic_evidence", strict: false, minimize: false })
PrognosticEvidenceSchema.index({ runId: 1, seq: 1 }, { unique: true })
PrognosticEvidenceSchema.index({ runId: 1, key: 1 }, { unique: true })

/** Saúde de uma entrega: último resultado válido e última tentativa, separados. */
export interface IPrognosticHealth {
    /** `<epicId>|<taskId>` */
    _id: string
    epicId: string
    taskId: string
    result: { state: HealthResult; reason: string; runId: string; at: Date; windowTo: Date } | null
    lastAttempt: { runId: string; status: RunStatus; at: Date; reason: string } | null
}

const PrognosticHealthSchema = new Schema<IPrognosticHealth>(
    {
        _id: { type: String, required: true },
        epicId: { type: String, required: true },
        taskId: { type: String, required: true },
        result: { type: Schema.Types.Mixed, default: null },
        lastAttempt: { type: Schema.Types.Mixed, default: null },
    },
    { collection: "prognostic_health", minimize: false },
)
PrognosticHealthSchema.index({ epicId: 1 })

export interface IPrognosticProposal extends ProposalDraft {
    _id: Types.ObjectId
    epicId: string
    runId: string
    status: ProposalStatus
    /** Análises posteriores que chegaram à mesma sugestão. */
    seenIn: string[]
    /** Texto e achados da análise mais recente que chegou a esta sugestão. */
    latest: (Omit<ProposalDraft, "fingerprint"> & { runId: string; appVersion: string; at: Date }) | null
    /** Texto do dono: uma análise nova não o substitui (OPE-278). */
    edit?: ProposalEditDto | null
    decision?: { by: { id: string; name: string }; at: Date; reason: string | null } | null
    /** Operação que reservou a proposta para virar tarefa. */
    operationKey?: string | null
    /** Tarefa criada pela aprovação (`taskId` é a entrega investigada). Reservada antes de a tarefa existir. */
    createdTaskId?: string | null
    origin?: ProposalOrigin | null
    /** A tarefa aprovada só entra no automático do épico depois desta liberação. */
    releasedAt?: Date | null
    createdAt: Date
}

const PrognosticProposalSchema = new Schema<IPrognosticProposal>(
    {
        epicId: { type: String, required: true },
        runId: { type: String, required: true },
        fingerprint: { type: String, required: true },
        signalKey: { type: String, default: null },
        status: { type: String, required: true, default: "open" },
        title: { type: String, required: true },
        type: { type: String, required: true },
        taskId: { type: String, default: null },
        code: { type: String, default: null },
        findings: { type: [String], default: [] },
        impact: { type: String, default: "" },
        risk: { type: String, default: "" },
        effort: { type: String, required: true },
        expectedResult: { type: String, default: "" },
        reassessment: { type: String, default: "" },
        seenIn: { type: [String], default: [] },
        latest: { type: Schema.Types.Mixed, default: null },
        brief: { type: Schema.Types.Mixed, default: null },
        edit: { type: Schema.Types.Mixed, default: null },
        decision: { type: Schema.Types.Mixed, default: null },
        operationKey: { type: String, default: null },
        createdTaskId: { type: String },
        origin: { type: Schema.Types.Mixed, default: null },
        releasedAt: { type: Date, default: null },
        createdAt: { type: Date, default: () => new Date() },
    },
    { collection: "prognostic_proposals" },
)
PrognosticProposalSchema.index({ epicId: 1, fingerprint: 1 }, { unique: true })
PrognosticProposalSchema.index({ epicId: 1, signalKey: 1 })
PrognosticProposalSchema.index({ runId: 1 })
PrognosticProposalSchema.index({ operationKey: 1 })
// Uma tarefa nasce de uma única proposta.
PrognosticProposalSchema.index({ createdTaskId: 1 }, { unique: true, partialFilterExpression: { createdTaskId: { $type: "string" } } })

/** `agent` = padrão do agente; os demais ids são de épicos. */
export interface IPrognosticSettings {
    _id: string
    settings: PrognosticSettings
    updatedAt: Date
    updatedBy: { id: string; name: string }
}

const PrognosticSettingsSchema = new Schema<IPrognosticSettings>({ _id: { type: String, required: true }, settings: { type: Schema.Types.Mixed, required: true }, updatedAt: { type: Date, required: true }, updatedBy: { type: Schema.Types.Mixed, required: true } }, { collection: "prognostic_settings", minimize: false })

export const PrognosticRun: Model<IPrognosticRun> = (models.PrognosticRun as Model<IPrognosticRun>) || model<IPrognosticRun>("PrognosticRun", PrognosticRunSchema)
export const PrognosticEvidence: Model<IPrognosticEvidence> = (models.PrognosticEvidence as Model<IPrognosticEvidence>) || model<IPrognosticEvidence>("PrognosticEvidence", PrognosticEvidenceSchema)
export const PrognosticHealth: Model<IPrognosticHealth> = (models.PrognosticHealth as Model<IPrognosticHealth>) || model<IPrognosticHealth>("PrognosticHealth", PrognosticHealthSchema)
export const PrognosticProposal: Model<IPrognosticProposal> = (models.PrognosticProposal as Model<IPrognosticProposal>) || model<IPrognosticProposal>("PrognosticProposal", PrognosticProposalSchema)
export const PrognosticSettingsDoc: Model<IPrognosticSettings> = (models.PrognosticSettings as Model<IPrognosticSettings>) || model<IPrognosticSettings>("PrognosticSettings", PrognosticSettingsSchema)

export type { PrognosticEngine }
