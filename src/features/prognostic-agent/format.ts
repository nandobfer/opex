import { EMPTY_METRIC, formatMetricValue } from "@/components/metrics/format"
import { formatCount, formatMoment, formatMs, formatRate } from "@/features/observability/format"
import { DAY_MS, EVIDENCE_RETENTION_DAYS, HISTORY_RETENTION_DAYS, observabilityProjectPath } from "@/features/observability/constants"
import type { ComparedMetric, FactDto, FactUnit, FactView, LevelDto, RunCostDto, RunSummaryDto } from "./types"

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

export const METRIC_LABELS: Record<ComparedMetric, string> = { error_rate: "taxa de erro", average: "tempo médio", p50: "tempo do meio (p50)", p95: "tempo dos 5% mais lentos (p95)" }

/** Valor de um período comparado; sem leitura, nunca zero. */
export function formatLevel(level: LevelDto | null, metric: ComparedMetric): string {
    if (!level) return EMPTY_METRIC
    if (metric === "error_rate") return level.attempts > 0 ? formatRate(level.errors / level.attempts) : EMPTY_METRIC
    return formatMs({ average: level.averageMs, p50: level.p50Ms, p95: level.p95Ms }[metric])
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

/** Painel da observabilidade com a mesma consulta que devolveu a medição. */
export function factPath({ projectId, environment, layer, view }: Pick<FactDto, "projectId" | "environment" | "layer"> & { view: FactView }): string {
    const lists = { versoes: view.releases, funcionalidades: view.features, operacoes: view.operations, tarefas: view.tasks, epicos: view.epics }
    return observabilityProjectPath(projectId, {
        aba: view.tab,
        de: new Date(view.from).toISOString(),
        ate: new Date(view.to).toISOString(),
        ambiente: environment,
        ...Object.fromEntries(Object.entries(lists).flatMap(([name, values]) => (values.length > 0 ? [[name, values.join(",")]] : []))),
        ...(layer ? { camada: layer } : {}),
        ...(view.versions ? { comparar: "versao", ...view.versions } : {}),
        ...(view.kind ? { tipo: view.kind } : {}),
    })
}

/** A E05 apaga as ocorrências em 30 dias e os resumos em 400, contados pela data de cada medição. Valem os períodos medidos dos dois lados: a janela da consulta
 * (`view`) pode ir além deles. */
export function expiredState({ metric, window, reference }: Pick<FactDto, "metric" | "window" | "reference">, now: number): "partial" | "full" | null {
    const limit = now - (metric === "occurrences" ? EVIDENCE_RETENTION_DAYS : HISTORY_RETENTION_DAYS) * DAY_MS
    const sides = reference ? [window, reference] : [window]
    if (sides.every(({ from }) => Date.parse(from) >= limit)) return null
    return sides.every(({ to }) => Date.parse(to) <= limit) ? "full" : "partial"
}
