import { EMPTY_METRIC, formatMetricValue } from "@/components/metrics/format"
import { formatCount, formatMoment, formatMs, formatRate } from "@/features/observability/format"
import { observabilityProjectPath } from "@/features/observability/constants"
import type { FactDto, FactUnit, RunCostDto, RunSummaryDto } from "./types"

/** Textos das análises. Módulo puro. */

const DAY = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric" })
export const formatDay = (iso: string) => DAY.format(new Date(iso))
export const formatWindow = ({ from, to }: { from: string; to: string }) => `${formatDay(from)} a ${formatDay(to)}`
export const formatExactWindow = ({ from, to }: { from: string; to: string }) => `${formatMoment(from)} a ${formatMoment(to)}`

export function formatFactValue(value: number | null, unit: FactUnit): string {
    if (value === null) return EMPTY_METRIC
    if (unit === "ms") return formatMs(value)
    if (unit === "fração") return formatRate(value)
    return `${formatCount(value)} ${unit}`
}

export function formatElapsed(ms: number): string {
    const seconds = Math.max(0, Math.round(ms / 1_000))
    if (seconds < 60) return `${seconds} s`
    const minutes = Math.floor(seconds / 60)
    return minutes < 60 ? `${minutes} min ${seconds % 60} s` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`
}

export const runElapsed = ({ startedAt, finishedAt }: Pick<RunSummaryDto, "startedAt" | "finishedAt">, now: number) => formatElapsed((finishedAt ? Date.parse(finishedAt) : now) - Date.parse(startedAt))

/** O que foi cobrado; sem isso, a estimativa identificada como tal. Desconhecido nunca vira zero. */
export function formatRunCost({ effectiveUsd, estimatedUsd }: RunCostDto): string {
    if (effectiveUsd !== null) return formatMetricValue(effectiveUsd, "usd")
    return estimatedUsd !== null ? `${formatMetricValue(estimatedUsd, "usd")} (estimado)` : "Desconhecido"
}

/** Painel da observabilidade no mesmo recorte da medição. */
export function factPath({ projectId, environment, window, taskId, operation, layer, metric }: Pick<FactDto, "projectId" | "environment" | "window" | "taskId" | "operation" | "layer" | "metric">): string {
    return observabilityProjectPath(projectId, {
        de: new Date(window.from).toISOString(),
        ate: new Date(window.to).toISOString(),
        ambiente: environment,
        ...(taskId ? { tarefas: taskId } : {}),
        ...(operation ? { operacoes: operation } : {}),
        ...(layer ? { camada: layer } : {}),
        ...(metric === "occurrences" ? { aba: "evidencias" } : {}),
    })
}
