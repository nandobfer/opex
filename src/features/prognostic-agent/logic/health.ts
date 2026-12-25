import { COMPARISON_LABELS, DAY_MS, STABLE_VALID_DAYS, type HealthResult, type HealthState, type RunStatus } from "../constants"
import type { EvidenceCheckDto, FindingComparisonDto, FindingDto, HealthDecision, HealthDto, ReportDto } from "../types"

/** Saúde das entregas: calculada pelo Opex a partir dos achados validados, nunca escolhida pelo agente. */

export type Stability = Readonly<Record<string, { ok: boolean; reason: string }>>

const RANK: readonly HealthResult[] = ["stable", "could_improve", "attention", "problem"]

function stateOf({ kind, severity, confidence }: FindingDto): HealthResult {
    if (kind === "opportunity") return "could_improve"
    const severe = severity === "high" || severity === "critical"
    return severe && confidence !== "low" ? "problem" : "attention"
}

type Reading = { state: HealthResult; reason: string }

/** O que a correção mostrou pesa na saúde mesmo que o agente não repita o achado. `null` = não decide. */
function correctionState({ result, severity }: Pick<FindingComparisonDto, "result" | "severity">): HealthResult | null {
    if (result === "partial") return "could_improve"
    if (result !== "regression" && result !== "persistent") return null
    return severity === "high" || severity === "critical" ? "problem" : "attention"
}

/** Resultado por entrega avaliada. `state` nulo mantém o último resultado válido. */
export function decideHealth(checks: readonly EvidenceCheckDto[], report: ReportDto | null, stability: Stability, comparisons: readonly FindingComparisonDto[] = []): HealthDecision[] {
    return checks.flatMap((check): HealthDecision[] => {
        const { taskId } = check
        if (!taskId) return []
        if (!check.ready) return [{ taskId, state: null, reason: check.missing.map(({ message }) => message).join(" ") }]
        if (!report) return [{ taskId, state: null, reason: "A análise terminou sem relatório." }]
        const compared = comparisons.filter((item) => item.taskId === taskId)
        const readings: Reading[] = [
            ...report.findings.filter((finding) => finding.taskId === taskId).map((finding) => ({ state: stateOf(finding), reason: finding.title })),
            ...compared.flatMap((item) => {
                const state = correctionState(item)
                return state ? [{ state, reason: `${COMPARISON_LABELS[item.result]}: ${item.title}` }] : []
            }),
        ]
        if (readings.length > 0) return [{ taskId, ...readings.reduce((worst, reading) => (RANK.indexOf(reading.state) > RANK.indexOf(worst.state) ? reading : worst)) }]
        if (compared.some(({ result }) => result === "inconclusive")) return [{ taskId, state: null, reason: "Ainda não dá para dizer se a correção resolveu o problema." }]
        // Um achado recusado pode ser sobre esta entrega: sem ele, a ausência de problema não está provada.
        if (report.discarded.findings > 0) return [{ taskId, state: null, reason: "Parte dos achados foi recusada na validação: a análise não comprova a estabilidade." }]
        const proof = stability[taskId]
        return [proof?.ok ? { taskId, state: "stable", reason: proof.reason } : { taskId, state: null, reason: proof?.reason ?? "Sem base para comprovar a estabilidade." }]
    })
}

export interface HealthFacts {
    taskId: string
    code: string
    title: string
    published: boolean
    /** Publicação mais recente da entrega. */
    lastPublishedAt: string | null
    result: Omit<NonNullable<HealthDto["result"]>, "expired"> | null
    lastAttempt: (NonNullable<HealthDto["lastAttempt"]> & { reason: string }) | null
}

const FAILED_REASONS: Partial<Record<RunStatus, string>> = {
    failed: "A análise mais recente falhou.",
    cancelled: "A análise mais recente foi cancelada.",
    interrupted: "A análise mais recente foi interrompida.",
}

/** Só a estabilidade vence: um problema continua valendo até uma análise mostrar o contrário. */
export const isExpired = ({ state, windowTo }: Pick<NonNullable<HealthFacts["result"]>, "state" | "windowTo">, now: number): boolean => state === "stable" && now - Date.parse(windowTo) > STABLE_VALID_DAYS * DAY_MS

export function currentHealth({ taskId, code, title, published, lastPublishedAt, result: saved, lastAttempt }: HealthFacts, now: number): HealthDto {
    const result = saved && { ...saved, expired: isExpired(saved, now) }
    const pending = lastAttempt && (!result || lastAttempt.runId !== result.runId) ? { runId: lastAttempt.runId, status: lastAttempt.status, at: lastAttempt.at } : null
    const dto = (state: HealthState, reason: string): HealthDto => ({ taskId, code, title, state, reason, result, lastAttempt: pending })
    if (result) {
        if (lastPublishedAt && Date.parse(lastPublishedAt) > Date.parse(result.windowTo)) return dto("reassessing", "Houve uma nova publicação depois do último resultado.")
        if (result.expired) return dto("waiting", `O último resultado foi Estável, mas o período analisado terminou há mais de ${STABLE_VALID_DAYS} dias. Analise de novo para confirmar.`)
        return dto(result.state, result.reason)
    }
    if (!published) return dto("not_evaluated", "Ainda não há registro da entrega em produção.")
    if (!lastAttempt) return dto("not_evaluated", "Nenhuma análise foi feita.")
    const failed = FAILED_REASONS[lastAttempt.status]
    return failed ? dto("not_evaluated", failed) : dto("waiting", lastAttempt.reason)
}
