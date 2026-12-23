import type { IAgenticWorkbench } from "@/lib/db/models/Agentic"
import type { RunState, WorkbenchStage } from "../constants"
import { workbenchWaitingReason } from "../logic"
import { asRunState, asStage } from "./dto"
import { isWorkbenchActive } from "./hub"

/**
 * A mesa está executando ou espera o quê? Regra única de "Trabalhos em andamento" e do grafo de épicos (OPE-273): as duas
 * telas sempre concordam. Só lê o documento da mesa; `WORKBENCH_ACTIVITY_FIELDS` é a seleção necessária.
 */

export const WORKBENCH_ACTIVITY_FIELDS = { stage: 1, runState: 1, pendingPermissions: 1, pendingForms: 1, refinementPending: 1, pendingTurn: 1, sentinel: 1 } as const

export type WorkbenchActivityDoc = Pick<IAgenticWorkbench, "stage" | "runState"> & Partial<Pick<IAgenticWorkbench, "pendingPermissions" | "pendingForms" | "refinementPending" | "pendingTurn" | "sentinel">> & { _id: unknown }

export interface WorkbenchActivity {
    stage: WorkbenchStage
    runState: RunState
    running: boolean
    /** Motivo (pt-BR) quando não está executando. */
    waitingFor: string | null
    waitingSlot: boolean
    pendingRequests: number
    pendingDecisions: number
}

export function workbenchActivity(doc: WorkbenchActivityDoc, slotQueuePosition: number | null): WorkbenchActivity {
    const stage = asStage(doc.stage)
    // "running" sem turno vivo neste processo (o app reiniciou) é interrupção, não execução.
    const runState = doc.runState === "running" && !isWorkbenchActive(String(doc._id)) ? "interrupted" : asRunState(doc.runState)
    // Em "Refinando" as perguntas são as do refinamento (só as contagens ficam na mesa).
    const pendingPermissions = (doc.pendingPermissions?.length ?? 0) + (doc.refinementPending?.permissions ?? 0)
    const pendingForms = (doc.pendingForms?.length ?? 0) + (doc.refinementPending?.forms ?? 0)
    const pendingDecisions = doc.sentinel?.pendingDecisions ?? 0
    const waitingSlot = Boolean(doc.pendingTurn)
    const waitingFor = workbenchWaitingReason({ stage, runState, pendingPermissions, pendingForms, waitingSlot, slotQueuePosition, sentinelPending: pendingDecisions })
    return { stage, runState, running: waitingFor === null, waitingFor, waitingSlot, pendingRequests: pendingPermissions + pendingForms, pendingDecisions }
}
