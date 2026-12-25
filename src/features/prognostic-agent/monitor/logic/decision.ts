import { HOUR_MS } from "../../constants"
import type { ConsumptionDto, EvidenceCheckDto } from "../../types"
import { OUTDATED_RETRY_MS, RETRY_LATER_MS, RETRY_SLOTS_MS, type WaitReason } from "../constants"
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
}

export function scheduleWait({ now, minIntervalHours, lastRunAt, running, slotTaken }: ScheduleFacts): Wait | null {
    if (running) return wait("running", "O épico já tem uma análise em andamento.", now + RETRY_SLOTS_MS)
    const free = (lastRunAt ?? 0) + minIntervalHours * HOUR_MS
    if (free > now) return wait("interval", `A última análise tem menos de ${minIntervalHours} h.`, free)
    if (slotTaken) return slotsWait(now)
    return null
}

export const slotsWait = (now: number) => wait("slots", "As vagas de análise estão ocupadas.", now + RETRY_SLOTS_MS)

export const noChangeWait = (now: number) => wait("no_change", "Nenhuma medição nem versão nova das entregas deste épico desde a última análise.", now + RETRY_LATER_MS)

/** Sem ler o período novo não dá para saber se há novidade: a amostra antiga não justifica gastar. */
export const unreadWait = (failure: string, now: number) => wait("evidence", `${failure} Sem essa leitura não dá para saber se há dados novos.`, now + RETRY_LATER_MS)

/** Renovação mais próxima entre as janelas esgotadas. */
export function quotaReset(windows: ConsumptionDto["quota"]["windows"], now: number): number | null {
    const resets = windows.flatMap(({ percentUsed, resetsAt }) => (percentUsed >= 100 && resetsAt && Date.parse(resetsAt) > now ? [Date.parse(resetsAt)] : []))
    return resets.length ? Math.min(...resets) : null
}

export interface SpendingFacts {
    now: number
    engine: { ok: boolean; reason: string | null }
    quota: ConsumptionDto["quota"]
    /** O que impede cobrar da origem atual (`billingWait`). */
    billing: Wait | null
    budget: BudgetInput
    spent: Spend
}

/** Origem que não pôde ser lida não é origem trocada: a autorização continua valendo e a leitura é repetida. */
export function billingWait(current: { fingerprint: string } | null, authorized: string | undefined, now: number): Wait | null {
    if (!current) return wait("engine", "Não foi possível ler a origem da cobrança agora. A sua autorização continua valendo.", now + RETRY_SLOTS_MS)
    return current.fingerprint === authorized ? null : wait("billing", "A origem da cobrança mudou desde a sua autorização. Confira e autorize de novo.", null)
}

export function spendingWait({ now, engine, quota, billing, budget, spent }: SpendingFacts): Wait | null {
    if (quota.state === "exhausted") return wait("quota", quota.message, quotaReset(quota.windows, now) ?? now + RETRY_LATER_MS)
    if (!engine.ok) return wait("engine", engine.reason ?? "O motor escolhido não está disponível.", now + RETRY_LATER_MS)
    if (billing) return billing
    const problem = budgetProblem(budget)
    if (problem) return wait("budget", problem, now + RETRY_LATER_MS)
    const blocked = budgetWait(budget, spent)
    return blocked ? wait("budget", blocked, monthStart(now, 1)) : null
}

/**
 * A nova tentativa usa uma configuração que o dono já trocou, e a tela só autoriza e ajusta a atual. Se esperar não resolve, ou só resolve
 * depois do prazo, ela dá lugar ao próximo ciclo. Uma falha passageira ainda é esperada.
 */
export const endsRetry = ({ nextAt }: Pick<Wait, "nextAt">, since: number) => nextAt === null || nextAt > since + OUTDATED_RETRY_MS

/** Basta uma entrega com base. Sem nenhuma, a análise paga não acontece. */
export function evidenceWait(checks: readonly EvidenceCheckDto[], now: number): Wait | null {
    if (checks.some(({ taskId, ready }) => taskId !== null && ready)) return null
    const waiting = checks.filter(({ taskId }) => taskId !== null)
    return wait("evidence", waiting.length === 0 ? "Nenhuma entrega deste épico tem registro em produção no período." : `Nenhuma das ${waiting.length === 1 ? "entregas" : `${waiting.length} entregas`} tem base suficiente para avaliar.`, now + RETRY_LATER_MS)
}
