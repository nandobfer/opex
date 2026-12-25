import { HOUR_MS } from "../../constants"
import type { ConsumptionDto, EvidenceCheckDto } from "../../types"
import { RETRY_LATER_MS, RETRY_SLOTS_MS, type WaitReason } from "../constants"
import { budgetProblem, budgetWait, monthStart, type BudgetInput, type Spend } from "./budget"

/** Conferências antes de gastar, da mais barata à mais cara. Cada uma devolve no máximo um motivo e a próxima tentativa. */

export interface Wait {
    reason: WaitReason
    message: string
    nextAt: number | null
}

const wait = (reason: WaitReason, message: string, nextAt: number | null): Wait => ({ reason, message, nextAt })

export interface ScheduleFacts {
    now: number
    minIntervalHours: number
    /** Última análise do épico, de qualquer origem, que não falhou. */
    lastRunAt: number | null
    running: boolean
    /** Análises automáticas ocupando a vaga da rotina, em qualquer épico. */
    slotTaken: boolean
    /** Horas consolidadas ou versão nova desde o fim do último período analisado. */
    newData: boolean
}

export function scheduleWait({ now, minIntervalHours, lastRunAt, running, slotTaken, newData }: ScheduleFacts): Wait | null {
    if (running) return wait("running", "O épico já tem uma análise em andamento.", now + RETRY_SLOTS_MS)
    const free = (lastRunAt ?? 0) + minIntervalHours * HOUR_MS
    if (free > now) return wait("interval", `A última análise tem menos de ${minIntervalHours} h.`, free)
    if (!newData) return wait("no_change", "Nenhuma medição nem versão nova desde a última análise.", now + RETRY_LATER_MS)
    if (slotTaken) return slotsWait(now)
    return null
}

export const slotsWait = (now: number) => wait("slots", "As vagas de análise estão ocupadas.", now + RETRY_SLOTS_MS)

/** Renovação mais próxima entre as janelas esgotadas. */
export function quotaReset(windows: ConsumptionDto["quota"]["windows"], now: number): number | null {
    const resets = windows.flatMap(({ percentUsed, resetsAt }) => (percentUsed >= 100 && resetsAt && Date.parse(resetsAt) > now ? [Date.parse(resetsAt)] : []))
    return resets.length ? Math.min(...resets) : null
}

export interface SpendingFacts {
    now: number
    engine: { ok: boolean; reason: string | null }
    quota: ConsumptionDto["quota"]
    /** A origem atual é a que o dono autorizou. */
    authorized: boolean
    budget: BudgetInput
    spent: Spend
}

export function spendingWait({ now, engine, quota, authorized, budget, spent }: SpendingFacts): Wait | null {
    if (quota.state === "exhausted") return wait("quota", quota.message, quotaReset(quota.windows, now) ?? now + RETRY_LATER_MS)
    if (!engine.ok) return wait("engine", engine.reason ?? "O motor escolhido não está disponível.", now + RETRY_LATER_MS)
    if (!authorized) return wait("billing", "A origem da cobrança mudou desde a sua autorização. Confira e autorize de novo.", null)
    const problem = budgetProblem(budget)
    if (problem) return wait("budget", problem, now + RETRY_LATER_MS)
    const blocked = budgetWait(budget, spent)
    return blocked ? wait("budget", blocked, monthStart(now, 1)) : null
}

/** Basta uma entrega com base. Sem nenhuma, a análise paga não acontece. */
export function evidenceWait(checks: readonly EvidenceCheckDto[], now: number): Wait | null {
    if (checks.some(({ taskId, ready }) => taskId !== null && ready)) return null
    const waiting = checks.filter(({ taskId }) => taskId !== null)
    return wait("evidence", waiting.length === 0 ? "Nenhuma entrega deste épico tem registro em produção no período." : `Nenhuma das ${waiting.length === 1 ? "entregas" : `${waiting.length} entregas`} tem base suficiente para avaliar.`, now + RETRY_LATER_MS)
}
