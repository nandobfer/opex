import { DomainError } from "@/lib/api/route"
import { AGENT_MAX_DAYS, DAY_MS, HISTORY_RETENTION_DAYS, HOUR_MS, OBSERVABILITY_TIMEZONE, OWNER_MAX_DAYS, PERIOD_HOURS, type ObservabilityEnvironment } from "../constants"
import type { ObservabilityReadInput } from "../schemas"
import type { GapDto } from "../types"

/**
 * O que quem consulta pode ler. Montado sempre no servidor (sessão do dono, turno do agente ou concessão), nunca a partir
 * da entrada. Um pedido fora do escopo é recusado; nunca é reduzido em silêncio.
 */
export type ObservabilityScope =
    | { kind: "owner" }
    | { kind: "agent" }
    | { kind: "grant"; id: string; projects: readonly string[]; environments: readonly ObservabilityEnvironment[]; from: number; to: number }

export interface ReadWindow {
    from: number
    to: number
}

const denied = (message: string) => new DomainError(403, message, "OUT_OF_SCOPE")
const floorHour = (at: number) => Math.floor(at / HOUR_MS) * HOUR_MS
const ceilHour = (at: number) => Math.ceil(at / HOUR_MS) * HOUR_MS

export function assertProject(scope: ObservabilityScope, project: string, environment: ObservabilityEnvironment): void {
    if (scope.kind !== "grant") return
    if (!scope.projects.includes(project)) throw denied("Este acesso não inclui o projeto pedido")
    if (!scope.environments.includes(environment)) throw denied("Este acesso não inclui o ambiente pedido")
}

/** Os limites da concessão são exatos: arredondar para a hora cheia daria acesso a dados de antes dela. */
export const windowAllowed = (scope: ObservabilityScope, { from, to }: ReadWindow) => scope.kind !== "grant" || (from >= scope.from && to <= scope.to)

/** Período da concessão até agora; `null` = sem limite de acesso. */
export const scopeRange = (scope: ObservabilityScope, now: number): ReadWindow | null => (scope.kind === "grant" ? { from: scope.from, to: Math.min(now, scope.to) } : null)

/** Período exato da consulta, até no máximo agora. */
export function resolveWindow(input: Pick<ObservabilityReadInput, "period" | "from" | "to">, scope: ObservabilityScope, now: number): ReadWindow {
    let window: ReadWindow
    if (input.from && input.to) window = { from: Date.parse(input.from), to: Math.min(now, Date.parse(input.to)) }
    else if (scope.kind === "grant" && !input.period) window = { from: scope.from, to: Math.min(now, scope.to) }
    else window = { from: floorHour(now) - PERIOD_HOURS[input.period ?? "7d"] * HOUR_MS, to: now }
    if (window.to <= window.from) throw new DomainError(400, "O período pedido está vazio ou no futuro", "INVALID_RANGE")
    const days = scope.kind === "owner" ? OWNER_MAX_DAYS : AGENT_MAX_DAYS
    if (window.to - window.from > days * DAY_MS + HOUR_MS) throw new DomainError(400, `Peça no máximo ${days} dias por consulta`, "RANGE_TOO_WIDE")
    if (window.from < now - HISTORY_RETENTION_DAYS * DAY_MS - HOUR_MS) throw new DomainError(400, `Os dados são guardados por ${HISTORY_RETENTION_DAYS} dias`, "RANGE_EXPIRED")
    if (!windowAllowed(scope, window)) throw denied("Este acesso não inclui o período pedido")
    return window
}

export const hourFormat = new Intl.DateTimeFormat("pt-BR", { timeZone: OBSERVABILITY_TIMEZONE, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })

/**
 * Parte do período que os resumos por hora respondem por inteiro. Uma hora só entra se couber toda: a que o início corta ficaria
 * com medições de antes dele, e a que o fim corta, com medições de depois. O que sobra vira lacuna. Sem nenhuma hora cheia,
 * `window` é nula: não há total que responda só pelo período pedido.
 */
export function hourlyWindow(window: ReadWindow, now: number): { window: ReadWindow | null; gaps: GapDto[] } {
    const from = ceilHour(window.from)
    // A hora corrente só tem medições até agora: ela vale quando o período também vai até agora.
    const to = window.to >= now ? window.to : floorHour(window.to)
    if (to <= from) return { window: null, gaps: [{ kind: "no_full_hour", message: `Nenhuma hora cheia de ${hourFormat.format(window.from)} a ${hourFormat.format(window.to)}: os totais são por hora e não respondem só por este trecho. As ocorrências usam o horário exato.` }] }
    const left = [...(from > window.from ? [[window.from, from]] : []), ...(to < window.to ? [[to, window.to]] : [])]
    return { window: { from, to }, gaps: left.map(([a, b]) => ({ kind: "limit", message: `Os totais são por hora cheia: o trecho de ${hourFormat.format(a)} a ${hourFormat.format(b)} ficou de fora.` })) }
}

export const previousWindow = ({ from, to }: ReadWindow): ReadWindow => ({ from: floorHour(from - (to - from)), to: from })
