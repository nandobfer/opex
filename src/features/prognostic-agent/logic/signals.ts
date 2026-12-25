import type { FactDraft, FindingDto, ProposalDraft } from "../types"

/** Identidade de um achado ou de uma proposta que não depende do texto: alvo, natureza e operações com medições citadas. */

export type SignalFact = Pick<FactDraft, "operation" | "projectId" | "metric">

/** `projeto|operação` das medições citadas, sem repetir. */
export const operationsOf = (ids: readonly string[], facts: ReadonlyMap<string, SignalFact>): string[] =>
    [
        ...new Set(
            ids.flatMap((id) => {
                const fact = facts.get(id)
                return fact?.operation ? [`${fact.projectId}|${fact.operation}`] : []
            }),
        ),
    ].sort()

/** Sem operação citada sobra o título, que é o que diferencia dois achados do mesmo tipo. */
export function findingSignal({ taskId, kind, category, facts: cited, title }: Pick<FindingDto, "taskId" | "kind" | "category" | "facts" | "title">, facts: ReadonlyMap<string, SignalFact>): string {
    const operations = operationsOf(cited, facts)
    return [taskId ?? "epic", kind, category, operations.length ? operations.join(",") : title.trim().toLowerCase()].join("/")
}

/** `null` = nenhuma operação citada: só a impressão digital do título vale. */
export function proposalSignal({ taskId, type, findings }: Pick<ProposalDraft, "taskId" | "type" | "findings">, report: readonly Pick<FindingDto, "id" | "facts">[], facts: ReadonlyMap<string, SignalFact>): string | null {
    const operations = operationsOf(report.filter(({ id }) => findings.includes(id)).flatMap((finding) => finding.facts), facts)
    return operations.length ? [taskId ?? "epic", type, operations.join(",")].join("/") : null
}
