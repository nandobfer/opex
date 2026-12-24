import type { WindowPeriod } from "../constants"
import type { PreviewDto } from "../types"

/** Escolhas da nova análise, sem React. Módulo puro. */

/** `custom` usa os dias escolhidos no calendário. */
export type PeriodChoice = { kind: WindowPeriod } | { kind: "custom"; start: string; end: string }

const localMidnight = (day: string) => new Date(`${day}T00:00:00-03:00`)

/** Campos de período do pedido; `null` enquanto o intervalo não está completo. */
export function periodInput(choice: PeriodChoice): { period: WindowPeriod } | { from: string; to: string } | null {
    if (choice.kind !== "custom") return { period: choice.kind }
    if (!choice.start || !choice.end) return null
    const end = localMidnight(choice.end)
    end.setUTCDate(end.getUTCDate() + 1)
    return { from: localMidnight(choice.start).toISOString(), to: end.toISOString() }
}

export interface Selection {
    ids: string[]
    /** Todas as entregas que podem entrar estão escolhidas. */
    whole: boolean
}

/** `null` = o épico inteiro. Entrega que deixou de poder entrar sai da escolha. */
export function selectionOf(preview: Pick<PreviewDto, "deliveries"> | undefined, picked: readonly string[] | null): Selection {
    const selectable = (preview?.deliveries ?? []).filter((delivery) => delivery.selectable).map(({ taskId }) => taskId)
    const ids = picked === null ? selectable : selectable.filter((id) => picked.includes(id))
    return { ids, whole: ids.length > 0 && ids.length === selectable.length }
}
