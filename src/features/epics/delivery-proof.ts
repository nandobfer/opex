import { DEPENDENCY_REASONS, type DependencyReason } from "./constants"

/**
 * Prova de entrega (módulo puro). Só um PR **mergeado na branch de destino** comprova a entrega: issue fechada ou tarefa
 * em Concluído são conclusões administrativas e não liberam ninguém. Guardamos fatos (os PRs); a prova é calculada na
 * leitura, então trocar a branch de destino da central reavalia tudo.
 */

export interface DeliveryPrFact {
    repo: string
    number: number
    url: string
    title: string
    state: "open" | "closed" | "merged"
    baseRef: string
    mergeSha: string | null
    mergedAt: Date | string | null
    via: "workbench" | "closes" | "code"
}

export interface DeliveryFacts {
    prs: readonly DeliveryPrFact[]
    defaultBranch: string | null
    checkedAt: Date | string | null
    error: string | null
}

export interface DeliveryPrRef {
    repo: string
    number: number
    url: string
    baseRef: string
    mergedAt: string | null
}

export type DeliveryProof = { delivered: true; pr: DeliveryPrRef } | { delivered: false; reason: DependencyReason; message: string; pr: DeliveryPrRef | null }

const refOf = (pr: DeliveryPrFact): DeliveryPrRef => ({ repo: pr.repo, number: pr.number, url: pr.url, baseRef: pr.baseRef, mergedAt: pr.mergedAt ? new Date(pr.mergedAt).toISOString() : null })

const missing = (reason: DependencyReason, pr: DeliveryPrRef | null = null, detail?: string): DeliveryProof => ({ delivered: false, reason, message: detail ? `${DEPENDENCY_REASONS[reason]}: ${detail}` : DEPENDENCY_REASONS[reason], pr })

/** `targetBranch`: branch de destino da central do repositório; sem central, vale a branch padrão gravada nos fatos. */
export function proofOf(facts: DeliveryFacts | null | undefined, targetBranch: string | null): DeliveryProof {
    const target = targetBranch ?? facts?.defaultBranch ?? null
    const merged = (facts?.prs ?? []).filter((pr) => pr.state === "merged")
    const proof = target ? merged.find((pr) => pr.baseRef === target) : undefined
    // Um merge já comprovado vale mesmo com a última consulta em erro ou antiga.
    if (proof) return { delivered: true, pr: refOf(proof) }
    if (!facts || (!facts.checkedAt && !facts.error)) return missing("no_data")
    if (facts.error) return missing("check_error", null, facts.error)
    if (!target) return missing("no_data")
    const open = facts.prs.find((pr) => pr.state === "open")
    if (open) return missing("open_pr", refOf(open), `#${open.number}`)
    if (merged[0]) return missing("wrong_branch", refOf(merged[0]), `#${merged[0].number} entrou em ${merged[0].baseRef || "outra branch"}, e o destino é ${target}`)
    return missing("no_pr")
}

/** O PR é a entrega da tarefa? Fecha a issue ou traz o código da tarefa no título (semelhança de título não vale). */
export function matchesTaskCode(title: string, code: string | null | undefined): boolean {
    if (!code) return false
    return new RegExp(`(^|[^\\w-])${code.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`, "i").test(title)
}

/**
 * O corpo do PR declara que fecha a issue? O GitHub só cria essa ligação quando o PR mira a branch padrão; com outra
 * branch de destino na central, a declaração só existe no texto.
 */
export function declaresClosing(body: string | null | undefined, repo: string, number: number): boolean {
    if (!body) return false
    const escaped = repo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    return new RegExp(`\\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\\b:?\\s+(?:${escaped}#|#|https://github\\.com/${escaped}/issues/)${number}(?!\\d)`, "i").test(body)
}

/** Junta os PRs conhecidos com os lidos agora: um merge comprovado nunca é perdido por uma leitura parcial. */
export function mergeDeliveryPrs<T extends DeliveryPrFact>(known: readonly T[], read: readonly T[]): T[] {
    const byKey = new Map<string, T>()
    for (const pr of [...known, ...read]) {
        const key = `${pr.repo.toLowerCase()}#${pr.number}`
        const current = byKey.get(key)
        if (!current) byKey.set(key, pr)
        else if (current.state === "merged" && pr.state !== "merged") continue
        else byKey.set(key, { ...pr, via: current.via === "workbench" ? "workbench" : pr.via, baseRef: pr.baseRef || current.baseRef, mergeSha: pr.mergeSha ?? current.mergeSha })
    }
    return [...byKey.values()]
}
