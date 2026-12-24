import type { PercentileDto, StatsDto } from "./types"
import { OBSERVABILITY_TIMEZONE } from "./constants"

/** Textos dos números da observabilidade. `null` é "—": sem base, nunca zero. */
export const EMPTY = "—"

const decimal = (value: number, digits = 1) => value.toLocaleString("pt-BR", { maximumFractionDigits: digits })

export const formatCount = (value: number) => Math.round(value).toLocaleString("pt-BR")

export function formatMs(value: number | null): string {
    if (value === null) return EMPTY
    const size = Math.abs(value)
    if (size < 1_000) return `${decimal(value, size < 10 ? 1 : 0)} ms`
    return size < 60_000 ? `${decimal(value / 1_000)} s` : `${decimal(value / 60_000)} min`
}

export function formatRate(value: number | null): string {
    if (value === null) return EMPTY
    if (value > 0 && value < 0.001) return "<0,1%"
    return `${decimal(value * 100)}%`
}

/** "3 de 120": a taxa nunca aparece sem a base. */
export const formatErrors = ({ errors, attempts }: Pick<StatsDto, "errors" | "attempts">) => `${formatCount(errors)} de ${formatCount(attempts)}`

/** O histograma só diz a faixa em que o percentil caiu. */
export const formatPercentile = (value: PercentileDto | null) => (value ? `${value.above ? "acima de" : "até"} ${formatMs(value.ms)}` : EMPTY)

const signed = (value: number, text: string) => (value > 0 ? `+${text}` : text)
export const formatRatio = (value: number | null) => (value === null ? EMPTY : signed(value, `${decimal(value * 100, 0)}%`))
/** Diferença entre duas taxas, em pontos percentuais. */
export const formatPoints = (value: number | null) => (value === null ? EMPTY : signed(value, `${decimal(value * 100)} p.p.`))
export const formatMsDelta = (value: number | null) => (value === null ? EMPTY : signed(value, formatMs(value)))

const formatter = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("pt-BR", { timeZone: OBSERVABILITY_TIMEZONE, ...options })
const hourPoint = formatter({ day: "2-digit", month: "2-digit", hour: "2-digit" })
const dayPoint = formatter({ day: "2-digit", month: "2-digit" })
const moment = formatter({ day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })
const precise = formatter({ day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })

/** Datas sempre no fuso das medições, não no do navegador. */
export const formatPoint = (iso: string, resolution: "hour" | "day" | null) => (resolution === "hour" ? `${hourPoint.format(new Date(iso)).replace(", ", " ")}h` : dayPoint.format(new Date(iso)))
export const formatMoment = (iso: string | null) => (iso ? moment.format(new Date(iso)).replace(", ", " ") : EMPTY)
export const formatPreciseMoment = (iso: string) => precise.format(new Date(iso)).replace(", ", " ")
