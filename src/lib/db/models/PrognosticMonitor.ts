import { Schema, model, models, type Model } from "mongoose"
import type { PrognosticEngine } from "@/features/prognostic-agent/constants"
import type { StoredState, WaitReason } from "@/features/prognostic-agent/monitor/constants"
import type { BillingKind } from "@/features/prognostic-agent/monitor/logic/billing"
import type { MonitorConfig } from "@/features/prognostic-agent/monitor/schemas"
import type { NoticeDto } from "@/features/prognostic-agent/monitor/types"
import type { EvidenceCheckDto } from "@/features/prognostic-agent/types"

/** Acompanhamento contínuo dos épicos (OPE-279): um documento por épico. Ver aicontext/modules/prognostic-agent.md, "Acompanhamento". */

export interface MonitorAttempt {
    /** Chave da análise, gravada antes de criá-la: depois de uma queda, a mesma chave é repetida. */
    key: string
    at: Date
    /** Período fixado na decisão, repetido junto com a chave. */
    from: Date
    to: Date
    publicationAt: Date | null
    /** Análise que esta tenta de novo; `null` = primeira tentativa da ocorrência. */
    retryOf: string | null
}

export interface IPrognosticMonitor {
    /** Id da tarefa principal do épico. */
    _id: string
    state: StoredState
    config: MonitorConfig
    /** Sobe a cada mudança do dono: uma decisão tomada com a revisão antiga é descartada. */
    revision: number
    /** Origem de cobrança autorizada pelo dono; só o resumo irreversível é guardado. */
    billing: { fingerprint: string; engine: PrognosticEngine; providerLabel: string; kind: BillingKind; at: Date; by: { id: string; name: string } } | null
    /** Primeira publicação ainda não reavaliada: as seguintes não a adiam. */
    publication: { at: Date; dueAt: Date } | null
    /** Até onde as publicações já foram consideradas. */
    consideredUntil: Date
    publicationsReadAt: Date | null
    nextAt: Date | null
    wait: { reason: WaitReason; message: string; nextAt: Date | null } | null
    attempt: MonitorAttempt | null
    checkedAt: Date | null
    checks: EvidenceCheckDto[]
    /** Reserva da rotina: vence se o processo cair no meio. */
    claimToken: string | null
    claimedUntil: Date | null
    /** Os últimos avisos, para a tela. */
    notices: NoticeDto[]
    /** Chaves de todos os avisos já dados: continuam valendo depois que o aviso sai da lista. */
    noticeKeys: string[]
    createdAt: Date
    updatedAt: Date
}

const PrognosticMonitorSchema = new Schema<IPrognosticMonitor>(
    {
        _id: { type: String, required: true },
        state: { type: String, required: true },
        config: { type: Schema.Types.Mixed, required: true },
        revision: { type: Number, default: 1 },
        billing: { type: Schema.Types.Mixed, default: null },
        publication: { type: Schema.Types.Mixed, default: null },
        consideredUntil: { type: Date, required: true },
        publicationsReadAt: { type: Date, default: null },
        nextAt: { type: Date, default: null },
        wait: { type: Schema.Types.Mixed, default: null },
        attempt: { type: Schema.Types.Mixed, default: null },
        checkedAt: { type: Date, default: null },
        checks: { type: Schema.Types.Mixed, default: [] },
        claimToken: { type: String, default: null },
        claimedUntil: { type: Date, default: null },
        notices: { type: Schema.Types.Mixed, default: [] },
        noticeKeys: { type: [String], default: [] },
        createdAt: { type: Date, required: true },
        updatedAt: { type: Date, required: true },
    },
    { collection: "prognostic_monitors", minimize: false },
)
PrognosticMonitorSchema.index({ state: 1, nextAt: 1 })

/** Contadores de um dia, somando todos os épicos. */
export interface IPrognosticMonitorDay {
    /** Dia em São Paulo (`2026-12-25`). */
    _id: string
    checks: number
    started: number
    /** Falhas da própria rotina, sem relação com o motor. */
    failures: number
    waits: Partial<Record<WaitReason, number>>
}

const PrognosticMonitorDaySchema = new Schema<IPrognosticMonitorDay>(
    { _id: { type: String, required: true }, checks: { type: Number, default: 0 }, started: { type: Number, default: 0 }, failures: { type: Number, default: 0 }, waits: { type: Schema.Types.Mixed, default: {} } },
    { collection: "prognostic_monitor_days", minimize: false },
)

export const PrognosticMonitor: Model<IPrognosticMonitor> = (models.PrognosticMonitor as Model<IPrognosticMonitor>) || model<IPrognosticMonitor>("PrognosticMonitor", PrognosticMonitorSchema)
export const PrognosticMonitorDay: Model<IPrognosticMonitorDay> = (models.PrognosticMonitorDay as Model<IPrognosticMonitorDay>) || model<IPrognosticMonitorDay>("PrognosticMonitorDay", PrognosticMonitorDaySchema)
