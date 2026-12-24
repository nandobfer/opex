"use client"

import { useCallback, useEffect, useRef, type SetStateAction } from "react"
import { useTelemetry } from "@nandobfer/integracoes/telemetria/react"
import type { TelemetryInteraction, TelemetryResult } from "@nandobfer/integracoes/telemetria/browser"
import { telemetryErrorType } from "@nandobfer/integracoes/telemetria"
import { telemetryPageScope, type OpexTelemetryOperation } from "@/features/telemetry/catalog"
import { TASK_FILTER_KEYS, type TaskFilters } from "../filters"

/** A busca conta uma vez, depois desta pausa na digitação. */
export const SEARCH_SETTLE_MS = 600

/** Campos de filtro que mudaram. Visualização e ordenação não são filtro. */
export function changedTaskFilters(before: TaskFilters, after: TaskFilters) {
    return TASK_FILTER_KEYS.filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]))
}

interface TaskListTelemetryInput {
    /** Filtros salvos já lidos. */
    ready: boolean
    /** Galeria de épicos: a lista de tarefas não aparece. */
    gallery: boolean
    list: { data?: unknown; isError: boolean; error: unknown }
    filters: TaskFilters
    setFilters: (next: SetStateAction<TaskFilters>) => void
}

interface PendingFilter {
    startedAt: number
    search: boolean
    /** Medida, à espera do fim da digitação. */
    result?: TelemetryResult
    timer?: ReturnType<typeof setTimeout>
}

/**
 * Mede a abertura e os filtros da lista de tarefas (OPE-275). Devolve o `setFilters` das ações do dono: restaurar os
 * filtros salvos não passa por ele e não conta. Nenhum valor filtrado sai daqui.
 */
export function useTaskListTelemetry({ ready, gallery, list, filters, setFilters }: TaskListTelemetryInput) {
    const telemetry = useTelemetry<OpexTelemetryOperation>()
    const loaded = list.data !== undefined
    const { isError, error } = list

    // Abertura: da entrada na tela até a lista aparecer. Quem entra pela galeria não abre a lista.
    const mountedAt = useRef<number | null>(null)
    const opening = useRef<TelemetryInteraction | "skipped" | null>(null)
    useEffect(() => {
        mountedAt.current ??= performance.now()
        if (!ready) return
        opening.current ??= gallery ? "skipped" : telemetry.start("tasks.list.open", { startedAt: mountedAt.current, scope: telemetryPageScope("/tarefas") })
        if (opening.current === "skipped") return
        if (loaded) opening.current.ok()
        else if (isError) opening.current.error(error)
        else if (gallery) opening.current.cancel()
    }, [telemetry, ready, gallery, loaded, isError, error])
    useEffect(
        () => () => {
            if (opening.current && opening.current !== "skipped") opening.current.cancel()
            opening.current = null
            mountedAt.current = null
        },
        [],
    )

    // Filtro: da mudança até a lista atualizar.
    const pending = useRef<PendingFilter | null>(null)
    const close = useCallback(() => {
        const current = pending.current
        if (!current) return
        pending.current = null
        clearTimeout(current.timer)
        telemetry.record("tasks.list.filter", current.result ?? { outcome: "cancelled", durationMs: performance.now() - current.startedAt })
    }, [telemetry])
    useEffect(() => close, [close])

    useEffect(() => {
        const current = pending.current
        if (!current || current.result || !(loaded || isError)) return
        const durationMs = performance.now() - current.startedAt
        current.result = loaded ? { outcome: "ok", durationMs } : { outcome: "error", errorType: telemetryErrorType(error), durationMs }
        if (current.search) current.timer = setTimeout(close, SEARCH_SETTLE_MS)
        else close()
    }, [filters, loaded, isError, error, close])

    const latest = useRef(filters)
    useEffect(() => {
        latest.current = filters
    }, [filters])

    return useCallback(
        (update: SetStateAction<TaskFilters>) => {
            // Comparado fora do `setFilters`: o React pode executar o atualizador duas vezes.
            const after = typeof update === "function" ? update(latest.current) : update
            const changed = changedTaskFilters(latest.current, after)
            latest.current = after
            if (changed.length > 0) {
                const search = changed.length === 1 && changed[0] === "search"
                // Mais uma letra da mesma busca substitui a medição anterior.
                if (search && pending.current?.search) clearTimeout(pending.current.timer)
                else close()
                pending.current = { startedAt: performance.now(), search }
            }
            setFilters(update)
        },
        [setFilters, close],
    )
}
