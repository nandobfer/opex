import type { EpicDispatchOrigin } from "@/lib/db/models/EpicExecution"
import type { EpicExecutionMode, EpicExecutionState } from "@/lib/db/models/Epic"
import type { TaskAgenticFlow } from "@/features/tasks/constants"
import type { EpicExecutionChange, HoldReason } from "./constants"
import type { IneligibleReason } from "./eligibility"
import type { EpicMetrics } from "./metrics"

/** Contrato da execução de um épico (OPE-274). */

export interface EpicExecutionSummaryDto {
    mode: EpicExecutionMode
    /** `null` = só o limite de mesas da central. */
    maxParallel: number | null
    /** `null` = o padrão da central. */
    flow: TaskAgenticFlow | null
    state: EpicExecutionState
}

export interface EpicCycleDto {
    number: number
    startedAt: string
    endedAt: string | null
    reason: string | null
}

/** Vagas da central de um repositório do épico. */
export interface EpicCentralSlotsDto {
    projectId: string
    limit: number
    /** Livres depois do que já está à frente: mesas ocupando vaga, retomadas esperando e a fila da central. */
    free: number
}

/** Situação de uma tarefa do épico para a execução. */
export interface EpicTaskExecutionDto {
    taskId: string
    /** Por que não pode ser iniciada agora; `null` = pode. */
    ineligible: IneligibleReason | null
    /** Encaminhada pelo épico e ainda sem mesa, ou retirada da automação. */
    dispatch: { status: "queued" | "failed" | "withdrawn"; origin: EpicDispatchOrigin; hold: HoldReason | null; attempts: number } | null
}

export interface EpicExecutionDto extends EpicExecutionSummaryDto {
    epicId: string
    /** Épico ativo: concluído e arquivado não executam. */
    active: boolean
    /** Última mudança de estado. */
    by: string | null
    at: string | null
    reason: string | null
    /** Posições do limite ocupadas: mesas executando ou esperando vaga para retomar. */
    running: number
    /** Encaminhadas pelo épico, ainda na fila da central. */
    queued: number
    /** Entregas que já podem começar, da mais para a menos recomendada. */
    eligible: string[]
    tasks: EpicTaskExecutionDto[]
    centrals: EpicCentralSlotsDto[]
    cycles: EpicCycleDto[]
    fetchedAt: string
}

/** Payload de `epic-execution-updated`. */
export interface EpicExecutionEvent {
    epicId: string
    kind: EpicExecutionChange
    /** Igual em todas as repetições do mesmo aviso. */
    key?: string
}

/** Painel de indicadores (`GET /api/epics/[id]/metrics`). */
export interface EpicMetricsDto extends EpicMetrics {
    epicId: string
    fetchedAt: string
}
