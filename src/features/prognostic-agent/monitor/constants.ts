import { DAY_MS, HOUR_MS, type Severity } from "../constants"

/** Acompanhamento contínuo dos épicos (OPE-279). Módulo puro. Ver aicontext/modules/prognostic-agent.md, "Acompanhamento". */

export const PROGNOSTIC_MONITOR_AUDIT_ENTITY = "PrognosticoAcompanhamento"
/** `{ epicId }` a cada mudança do acompanhamento; `notice` identifica um aviso novo. */
export const PROGNOSTIC_MONITOR_EVENT = "prognostic-monitor-updated"

/** O que fica gravado; os demais estados são calculados na leitura. */
export const STORED_STATES = ["disabled", "active", "paused"] as const
export type StoredState = (typeof STORED_STATES)[number]

export const MONITOR_STATES = ["disabled", "collecting", "monitoring", "analyzing", "paused"] as const
export type MonitorState = (typeof MONITOR_STATES)[number]
export const MONITOR_STATE_LABELS: Record<MonitorState, string> = { disabled: "Desativado", collecting: "Coletando dados", monitoring: "Monitorando", analyzing: "Analisando", paused: "Pausado" }

/** Por que a rotina não criou a análise. Cada passada grava um só motivo. */
export const WAIT_REASONS = ["interval", "running", "no_change", "evidence", "quota", "slots", "budget", "billing", "engine", "failure"] as const
export type WaitReason = (typeof WAIT_REASONS)[number]
export const WAIT_LABELS: Record<WaitReason, string> = {
    interval: "Intervalo mínimo",
    running: "Análise em andamento",
    no_change: "Sem dados novos",
    evidence: "Faltam dados",
    quota: "Cota esgotada",
    slots: "Vagas ocupadas",
    budget: "Orçamento do mês",
    billing: "Cobrança a confirmar",
    engine: "Motor indisponível",
    failure: "Falha na análise",
}

export const RETRY_LATER_MS = 6 * HOUR_MS
export const RETRY_SLOTS_MS = 5 * 60_000
/** Quanto uma nova tentativa com configuração já trocada pode esperar antes de dar lugar ao próximo ciclo. */
export const OUTDATED_RETRY_MS = DAY_MS

/** Reserva do épico pela rotina: vence se o processo cair no meio. */
export const CLAIM_MS = 5 * 60_000
/** Épicos conferidos por passada, para a rotina caber no minuto. */
export const MONITORS_PER_TICK = 5
/** As publicações de cada épico são relidas neste intervalo. */
export const PUBLICATIONS_EVERY_MS = 15 * 60_000
/** Das vagas de análise, quantas a rotina pode ocupar: a outra fica para o clique do dono. */
export const MAX_AUTOMATIC_RUNS = 1

export const MAX_NOTICES = 50
export const DEFAULT_MIN_INTERVAL_HOURS = 24
export const DEFAULT_NOTICE_SEVERITY: Severity = "high"
export const MAX_FREQUENCY_DAYS = 90
export const FREQUENCY_OPTIONS = [1, 7, 14, 30] as const
export const DEFAULT_FREQUENCY_DAYS = 7
export const FREQUENCY_MS = (days: number) => days * DAY_MS

export const NOTICE_KINDS = ["regression", "persistent", "finding", "billing", "failure"] as const
export type NoticeKind = (typeof NOTICE_KINDS)[number]
