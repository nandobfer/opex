import type { HealthResult, HealthState, RunStatus } from "../constants"
import type { EvidenceCheckDto, FindingDto, HealthDecision, HealthDto, ReportDto } from "../types"

/** Saúde das entregas: calculada pelo Opex a partir dos achados validados, nunca escolhida pelo agente. */

export type Stability = Readonly<Record<string, { ok: boolean; reason: string }>>

const RANK: readonly HealthResult[] = ["stable", "could_improve", "attention", "problem"]

function stateOf({ kind, severity, confidence }: FindingDto): HealthResult {
    if (kind === "opportunity") return "could_improve"
    const severe = severity === "high" || severity === "critical"
    return severe && confidence !== "low" ? "problem" : "attention"
}

/** Resultado por entrega avaliada. `state` nulo mantém o último resultado válido. */
export function decideHealth(checks: readonly EvidenceCheckDto[], report: ReportDto | null, stability: Stability): HealthDecision[] {
    return checks.flatMap((check): HealthDecision[] => {
        const { taskId } = check
        if (!taskId) return []
        if (!check.ready) return [{ taskId, state: null, reason: check.missing.map(({ message }) => message).join(" ") }]
        if (!report) return [{ taskId, state: null, reason: "A análise terminou sem relatório." }]
        const own = report.findings.filter((finding) => finding.taskId === taskId)
        if (own.length > 0) {
            const worst = own.reduce((current, finding) => (RANK.indexOf(stateOf(finding)) > RANK.indexOf(stateOf(current)) ? finding : current))
            return [{ taskId, state: stateOf(worst), reason: worst.title }]
        }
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
    result: HealthDto["result"]
    lastAttempt: (NonNullable<HealthDto["lastAttempt"]> & { reason: string }) | null
}

const FAILED_REASONS: Partial<Record<RunStatus, string>> = {
    failed: "A análise mais recente falhou.",
    cancelled: "A análise mais recente foi cancelada.",
    interrupted: "A análise mais recente foi interrompida.",
}

export function currentHealth({ taskId, code, title, published, lastPublishedAt, result, lastAttempt }: HealthFacts): HealthDto {
    const pending = lastAttempt && (!result || lastAttempt.runId !== result.runId) ? { runId: lastAttempt.runId, status: lastAttempt.status, at: lastAttempt.at } : null
    const dto = (state: HealthState, reason: string): HealthDto => ({ taskId, code, title, state, reason, result, lastAttempt: pending })
    if (result) {
        if (lastPublishedAt && Date.parse(lastPublishedAt) > Date.parse(result.windowTo)) return dto("reassessing", "Houve uma nova publicação depois do último resultado.")
        return dto(result.state, result.reason)
    }
    if (!published) return dto("not_evaluated", "Ainda não há registro da entrega em produção.")
    if (!lastAttempt) return dto("not_evaluated", "Nenhuma análise foi feita.")
    const failed = FAILED_REASONS[lastAttempt.status]
    return failed ? dto("not_evaluated", failed) : dto("waiting", lastAttempt.reason)
}
