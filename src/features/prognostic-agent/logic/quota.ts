import type { ConsumptionDto } from "../types"

/** Situação da cota mostrada antes do disparo. Só uma cota comprovadamente esgotada bloqueia; o que não dá para medir aparece assim. */

export type QuotaDto = ConsumptionDto["quota"]
export interface QuotaMeter {
    label: string
    percentUsed: number
    resetsAt: string | null
}

export const unknownQuota = (message: string): QuotaDto => ({ state: "unknown", message, windows: [] })

export function quotaOf(windows: QuotaMeter[], limitReached = false): QuotaDto {
    if (windows.length === 0 && !limitReached) return unknownQuota("O provedor não informou a cota.")
    const full = windows.find(({ percentUsed }) => percentUsed >= 100)
    if (full || limitReached) return { state: "exhausted", message: full ? `A cota "${full.label}" acabou.` : "A cota acabou.", windows }
    return { state: "ok", message: "Há cota disponível.", windows }
}

/**
 * Cota de um provedor do host com várias contas: basta uma conta com espaço para a análise poder começar. Janelas sem percentual
 * não dizem nada sobre o limite.
 */
export function accountsQuota(windows: readonly { label: string; account: string | null; usedPercent: number | null; resetAt: string | null }[]): QuotaDto {
    const accounts = new Map<string, QuotaMeter[]>()
    for (const { label, account, usedPercent, resetAt } of windows) {
        if (usedPercent === null) continue
        accounts.set(account ?? "", [...(accounts.get(account ?? "") ?? []), { label: account ? `${account} · ${label}` : label, percentUsed: usedPercent, resetsAt: resetAt }])
    }
    const all = [...accounts.values()]
    const available = all.find((meters) => meters.every(({ percentUsed }) => percentUsed < 100))
    const quota = quotaOf(all.flat())
    return available && quota.state === "exhausted" ? { ...quota, state: "ok", message: "Há cota em ao menos uma conta." } : quota
}
