import type { EpicExecutionMode, EpicExecutionState } from "@/lib/db/models/Epic"

/** Vocabulário da execução dos épicos (OPE-274). Módulo PURO (cliente e servidor). */

export const EPIC_EXECUTION_MODES = ["manual", "assisted", "automatic"] as const satisfies readonly EpicExecutionMode[]

export const EPIC_EXECUTION_MODE_LABELS: Record<EpicExecutionMode, string> = {
    manual: "Manual",
    assisted: "Assistido",
    automatic: "Automático",
}

export const EPIC_EXECUTION_MODE_HINTS: Record<EpicExecutionMode, string> = {
    manual: "Você abre cada mesa. O épico só mostra o que está disponível e o que está bloqueado.",
    assisted: "O Opex sugere as próximas entregas e avisa quando algo é liberado. Você escolhe o que iniciar.",
    automatic: "Depois que você clicar em Iniciar épico, o Opex abre as mesas das entregas liberadas, dentro dos limites.",
}

export const EPIC_EXECUTION_STATE_LABELS: Record<EpicExecutionState, string> = {
    idle: "Não iniciada",
    running: "Em execução",
    paused: "Pausada",
}

export const DEFAULT_EXECUTION_MODE: EpicExecutionMode = "assisted"

export const MAX_PARALLEL_MIN = 1
export const MAX_PARALLEL_MAX = 10

/** Critério único de entrega: não há opção mais fraca. */
export const DELIVERY_CRITERION_LABEL = "Merge na branch de destino"
export const DELIVERY_CRITERION_HINT = "Mesa terminada, PR aberto ou merge em outra branch não liberam as próximas entregas."

/** Rótulo do fluxo quando o épico não escolhe um. */
export const EPIC_FLOW_INHERIT_LABEL = "Padrão da central"

export const PAUSE_REASON_MAX = 300

/** Aberturas de mesa tentadas antes de pedir a atenção do dono. */
export const DISPATCH_MAX_ATTEMPTS = 3
/** Espera antes da 2ª e da 3ª tentativa. */
export const DISPATCH_RETRY_MS = [60_000, 5 * 60_000] as const

/** Evento Pusher (`private-app`) da execução de um épico. Payload: `{ epicId, kind, key? }`; `key` = aviso que pode se repetir. */
export const EPIC_EXECUTION_UPDATED_EVENT = "epic-execution-updated"

/** `released`, `failed` e `completed` também viram aviso em qualquer tela. */
export type EpicExecutionChange = "config" | "started" | "paused" | "resumed" | "dispatched" | "opened" | "withdrawn" | "released" | "failed" | "completed" | "stopped"

/** Por que um card posto na fila pelo épico não disputa vaga agora. */
export const HOLD_REASONS = {
    epic_paused: "Épico pausado",
    epic_limit: "Limite do épico",
    retry: "Nova tentativa em instantes",
    attempts: "Não foi possível abrir a mesa",
    finished: "Entrega já terminada",
    old_cycle: "De um ciclo anterior do épico",
    awaiting_release: "Aguarda sua liberação",
} as const
export type HoldReason = keyof typeof HOLD_REASONS

/** Como um encaminhamento terminou (categorias da telemetria). */
export type DispatchEndReason = "opened" | "opened_by_owner" | "withdrawn_by_owner" | "epic_closed" | "left_epic" | "finished" | "start_failed" | "blocked"

/** O que segura uma entrega na telemetria: a fila (`central_slots` = só falta vaga na central), um pré-requisito ou a central. */
export type ObservedHold = HoldReason | "central_slots" | "dependency" | "no_central" | "central_disabled" | "no_queue"

/** `held` conta a espera quando começa; `unheld` traz a duração dela quando termina; `missed` = observação que chegou mais de 7 dias depois e não entrou. */
export type EpicMetricEvent = EpicExecutionChange | "held" | "unheld" | "missed"

export const EPIC_EXECUTION_ERROR = {
    held: "EPIC_EXECUTION_HELD",
    notAutomatic: "EPIC_NOT_AUTOMATIC",
    notRunning: "EPIC_NOT_RUNNING",
    alreadyRunning: "EPIC_ALREADY_RUNNING",
    notEligible: "EPIC_TASK_NOT_ELIGIBLE",
    nothingToDo: "EPIC_NOTHING_TO_START",
} as const

/** De onde veio a decisão sobre a execução (registrado na auditoria). */
export type EpicCommandSource = "tela" | "agente"
