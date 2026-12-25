import { NOT_OCCUPYING_STAGES } from "@/features/agentic/constants"
import type { IEpic, IEpicCycle, IEpicExecution } from "@/lib/db/models/Epic"
import { DEFAULT_EXECUTION_MODE } from "./constants"
import type { EpicExecutionSummaryDto } from "./types"

/** Regras da execução automática (módulo PURO, cliente e servidor). */

/** Execução com os padrões: épicos criados antes da OPE-274 não têm o campo. */
export function executionOf(epic: Pick<IEpic, "execution">): IEpicExecution {
    return { mode: DEFAULT_EXECUTION_MODE, maxParallel: null, flow: null, state: "idle", runId: null, by: null, at: null, reason: null, suggestedTaskIds: null, ...epic.execution }
}

export function toExecutionSummary(epic: Pick<IEpic, "execution">): EpicExecutionSummaryDto {
    const { mode, maxParallel, flow, state } = executionOf(epic)
    return { mode, maxParallel, flow, state }
}

/** Ciclos com o primeiro deduzido das datas do épico. */
export function cyclesOf(epic: Pick<IEpic, "cycles" | "createdAt" | "concludedAt">): IEpicCycle[] {
    if (epic.cycles?.length) return epic.cycles
    return [{ number: 1, startedAt: epic.createdAt, endedAt: epic.concludedAt ?? null, by: null, reason: null, deliveredTaskIds: [] }]
}

export const currentCycle = (epic: Parameters<typeof cyclesOf>[0]): IEpicCycle => cyclesOf(epic).at(-1)!

export interface LimitWorkbench {
    stage: string
    runState: string
    /** Vai voltar a executar sozinha: aguarda vaga na central ou a recuperação depois de um reinício. */
    waitingSlot: boolean
}

/**
 * Mesa que ocupa uma posição do limite do épico: executando ou prestes a retomar, inclusive a aberta à mão.
 * Fica de fora a que espera o dono (plano, prévia, PR) e a que falhou: uma falha segura só as sucessoras dela.
 */
export function countsTowardLimit(workbench: LimitWorkbench): boolean {
    if (workbench.waitingSlot) return true
    if (workbench.runState === "failed" || workbench.runState === "interrupted") return false
    return !NOT_OCCUPYING_STAGES.includes(workbench.stage)
}

/** Quantas entregas ainda podem ser encaminhadas; `Infinity` sem limite próprio (vale só o da central). */
export function freeSlots(limit: { maxParallel: number | null; running: number; queued: number }): number {
    return limit.maxParallel === null ? Number.POSITIVE_INFINITY : Math.max(0, limit.maxParallel - limit.running - limit.queued)
}

export type IneligibleReason = "not_counted" | "finished" | "workbench" | "queued" | "blocked" | "awaiting_release" | "withdrawn" | "failed" | "no_central" | "central_disabled" | "no_queue"

export const INELIGIBLE_LABELS: Record<IneligibleReason, string> = {
    not_counted: "Cancelada ou arquivada",
    finished: "Já concluída",
    workbench: "Já tem mesa",
    queued: "Já está na fila",
    blocked: "Bloqueada por pré-requisito",
    awaiting_release: "Aprovada na análise: aguarda sua liberação",
    withdrawn: "Retirada por você",
    failed: "Não foi possível abrir a mesa",
    no_central: "O projeto não tem central de desenvolvimento",
    central_disabled: "A central do projeto está desativada",
    no_queue: "A central do projeto não tem coluna de fila",
}

/** A entrega está liberada; quem não pode recebê-la é a central do projeto. */
export const CENTRAL_PROBLEMS: ReadonlySet<IneligibleReason> = new Set(["no_central", "central_disabled", "no_queue"])

export interface EligibilityInput {
    counted: boolean
    concluded: boolean
    delivered: boolean
    hasWorkbench: boolean
    inQueue: boolean
    blocked: boolean
    /** Nasceu de uma proposta aprovada e o dono ainda não a liberou (OPE-278). */
    awaitingRelease: boolean
    /** Situação da central do projeto; `null` = pronta para receber. */
    centralProblem: "no_central" | "central_disabled" | "no_queue" | null
    /** Último encaminhamento da tarefa na execução em curso. */
    lastDispatch: "withdrawn" | "failed" | null
}

/** Por que a entrega não pode ser encaminhada agora; `null` = pode. */
export function ineligibleReason(input: EligibilityInput): IneligibleReason | null {
    if (!input.counted) return "not_counted"
    if (input.concluded || input.delivered) return "finished"
    if (input.hasWorkbench) return "workbench"
    if (input.lastDispatch === "failed") return "failed"
    // Antes da fila e do bloqueio: a central também segura o card até o dono liberar.
    if (input.awaitingRelease) return "awaiting_release"
    // Na fila de uma central que não abre mesa: o que falta é a central.
    if (input.inQueue) return input.centralProblem ?? "queued"
    if (input.blocked) return "blocked"
    if (input.lastDispatch === "withdrawn") return "withdrawn"
    return input.centralProblem
}
