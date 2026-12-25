import { SEVERITIES, type Severity } from "../../constants"
import type { FindingComparisonDto, FindingDto } from "../../types"
import { findingSignal, type SignalFact } from "../../logic/signals"
import type { NoticeDto } from "../types"

/** Avisos do acompanhamento. A chave não muda enquanto o mesmo achado tiver o mesmo resultado e gravidade. */

type Draft = Omit<NoticeDto, "at">

const atLeast = (severity: Severity, minimum: Severity) => SEVERITIES.indexOf(severity) >= SEVERITIES.indexOf(minimum)

export interface NoticeInput {
    epicId: string
    runId: string
    findings: readonly FindingDto[]
    comparisons: readonly FindingComparisonDto[]
    facts: ReadonlyMap<string, SignalFact>
    minimum: Severity
}

export function noticesOf({ epicId, runId, findings, comparisons, facts, minimum }: NoticeInput): Draft[] {
    const compared = comparisons.flatMap((item): Draft[] => {
        // Regressão comprovada avisa sempre, qualquer que seja a gravidade.
        if (item.result !== "regression" && !(item.result === "persistent" && atLeast(item.severity, minimum))) return []
        const regression = item.result === "regression"
        return [{ key: `${epicId}|${item.key}|${item.result}|${item.severity}`, kind: regression ? "regression" : "persistent", title: regression ? "Regressão depois da correção" : "O problema continua depois da correção", message: item.title, severity: item.severity, runId, findingId: item.findingId }]
    })
    // O achado sobre o mesmo sinal que a comparação já avisou não vira um segundo aviso.
    const signals = new Set(comparisons.filter(({ result }) => result === "regression" || result === "persistent").map(({ signal }) => signal))
    const found = findings.flatMap((finding): Draft[] => {
        const signal = findingSignal(finding, facts)
        if (finding.kind !== "problem" || !atLeast(finding.severity, minimum) || signals.has(signal)) return []
        return [{ key: `${epicId}|${signal}|finding|${finding.severity}`, kind: "finding", title: "Problema encontrado", message: finding.title, severity: finding.severity, runId, findingId: finding.id }]
    })
    return [...compared, ...found]
}

/** Só os que ainda não foram dados, sem repetir dentro do mesmo lote. */
export function newNotices<T extends { key: string }>(drafts: readonly T[], given: readonly { key: string }[]): T[] {
    const known = new Set(given.map(({ key }) => key))
    return drafts.filter(({ key }) => !known.has(key) && known.add(key))
}
