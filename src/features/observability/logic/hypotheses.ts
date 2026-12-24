/**
 * Hipóteses de vínculo entre operação e entrega: a operação foi medida pela primeira vez na versão que trouxe a entrega.
 * É só um indício, porque outra entrega da mesma versão pode ser a responsável. Nunca entra em total nem é gravada.
 */
export interface FirstSeen {
    operation: string
    /** Versão da primeira medição; nula se veio de antes da primeira versão conhecida. */
    releaseId: string | null
}

export interface BroughtDelivery {
    taskId: string
    releaseId: string
}

export interface Hypothesis {
    operation: string
    taskId: string
    releaseId: string
    /** Entregas da mesma versão: quanto mais, mais fraca a hipótese. */
    candidates: number
}

export const linkKey = (operation: string, taskId: string) => `${operation}|${taskId}`

/** `decided`: pares já confirmados ou recusados, que não voltam como hipótese. */
export function hypothesesOf(operations: readonly FirstSeen[], brought: readonly BroughtDelivery[], decided: ReadonlySet<string>): Hypothesis[] {
    return operations.flatMap(({ operation, releaseId }) => {
        if (!releaseId) return []
        const candidates = [...new Set(brought.filter((item) => item.releaseId === releaseId).map(({ taskId }) => taskId))]
        return candidates.filter((taskId) => !decided.has(linkKey(operation, taskId))).map((taskId) => ({ operation, taskId, releaseId, candidates: candidates.length }))
    })
}
