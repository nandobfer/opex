import { DomainError } from "@/lib/api/route"
import { AGENT_MAX_DAYS, DAY_MS, HISTORY_RETENTION_DAYS, HOUR_MS, OWNER_MAX_DAYS, PERIOD_HOURS, type ObservabilityEnvironment } from "../constants"
import type { ObservabilityReadInput } from "../schemas"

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

export function assertProject(scope: ObservabilityScope, project: string, environment: ObservabilityEnvironment): void {
    if (scope.kind !== "grant") return
    if (!scope.projects.includes(project)) throw denied("Este acesso não inclui o projeto pedido")
    if (!scope.environments.includes(environment)) throw denied("Este acesso não inclui o ambiente pedido")
}

export function assertWindow(scope: ObservabilityScope, { from, to }: ReadWindow): void {
    if (scope.kind === "grant" && (from < floorHour(scope.from) || to > scope.to)) throw denied("Este acesso não inclui o período pedido")
}

export const windowAllowed = (scope: ObservabilityScope, { from, to }: ReadWindow) => scope.kind !== "grant" || (from >= floorHour(scope.from) && to <= scope.to)

/** Período da consulta, do início de uma hora até no máximo agora. */
export function resolveWindow(input: Pick<ObservabilityReadInput, "period" | "from" | "to">, scope: ObservabilityScope, now: number): ReadWindow {
    let window: ReadWindow
    if (input.from && input.to) window = { from: floorHour(Date.parse(input.from)), to: Math.min(now, Date.parse(input.to)) }
    else if (scope.kind === "grant" && !input.period) window = { from: floorHour(scope.from), to: Math.min(now, scope.to) }
    else window = { from: floorHour(now) - PERIOD_HOURS[input.period ?? "7d"] * HOUR_MS, to: now }
    if (window.to <= window.from) throw new DomainError(400, "O período pedido está vazio ou no futuro", "INVALID_RANGE")
    const days = scope.kind === "owner" ? OWNER_MAX_DAYS : AGENT_MAX_DAYS
    if (window.to - window.from > days * DAY_MS + HOUR_MS) throw new DomainError(400, `Peça no máximo ${days} dias por consulta`, "RANGE_TOO_WIDE")
    if (window.from < now - HISTORY_RETENTION_DAYS * DAY_MS - HOUR_MS) throw new DomainError(400, `Os dados são guardados por ${HISTORY_RETENTION_DAYS} dias`, "RANGE_EXPIRED")
    assertWindow(scope, window)
    return window
}

export const previousWindow = ({ from, to }: ReadWindow): ReadWindow => ({ from: floorHour(from - (to - from)), to: from })
