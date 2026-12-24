import { TELEMETRY_PROJECTS } from "@/features/telemetry/constants"
import { ObservabilityState, type IObservabilitySignal, type IObservabilityState } from "@/lib/db/models/Observability"
import { HOUR_MS, type ObservabilityEnvironment } from "../constants"
import { PROJECT_METRICS } from "../project-metrics"
import type { ProjectDto, SignalDto } from "../types"
import { ReleaseHistory } from "./releases"
import { scopeRange, type ObservabilityScope } from "./scope"

/** Acima disto sem fechar horas, a rotina está parada ou falhando. */
const LATE_MS = 3 * HOUR_MS

const missing = (message: string): SignalDto => ({ state: "missing", message, checkedAt: null })

const signalOf = (signal: IObservabilitySignal | null | undefined): SignalDto =>
    signal ? { state: signal.state, message: signal.message, checkedAt: signal.checkedAt ? new Date(signal.checkedAt).toISOString() : null } : { state: "unchecked", message: "Ainda não verificado. A rotina roda a cada 15 minutos.", checkedAt: null }

function instrumentationOf(project: string): SignalDto {
    const groups = PROJECT_METRICS[project]
    if (!groups) return missing("O Opex ainda não conhece as métricas deste projeto.")
    if (project === "opex") return { state: "ok", message: "Operações do SDK e métricas da API.", checkedAt: null }
    const absent = [...(groups.some(({ operationLabel }) => operationLabel) ? [] : ["operações"]), ...(groups.some(({ histogram, durationSum }) => histogram || durationSum) ? [] : ["tempo"]), ...(groups.some(({ histogram }) => histogram) ? [] : ["percentis"])]
    return { state: "partial", message: `Métricas próprias do projeto, sem o SDK${absent.length ? `. Faltam: ${absent.join(", ")}` : ""}.`, checkedAt: null }
}

function collectionOf(state: IObservabilityState | undefined, mapped: boolean, now: number): SignalDto {
    if (!mapped) return missing("Sem consolidação: o projeto não tem métricas mapeadas.")
    const checkedAt = state?.lastRunAt?.toISOString() ?? null
    if (state?.lastError) return { state: "unavailable", message: state.lastError, checkedAt }
    if (!state?.consolidatedUntil) return { state: "unchecked", message: "O histórico ainda não foi consolidado.", checkedAt }
    if (now - state.consolidatedUntil.getTime() > LATE_MS) return { state: "partial", message: "A consolidação está atrasada. Confira a rotina em Integrações › Crons.", checkedAt }
    return { state: "ok", message: "Histórico em dia.", checkedAt }
}

/** Fora da produção só existem as operações do SDK do Opex: a situação das fontes da produção não responde por outro ambiente. */
const unmeasured = (project: string) => ({
    prometheus: missing("Só a produção tem alvo no Prometheus."),
    umami: missing("Só a produção é medida no Umami."),
    instrumentation: project === "opex" ? ({ state: "partial", message: "Só as operações do SDK.", checkedAt: null } satisfies SignalDto) : missing("Só a produção deste projeto é medida."),
    collection: missing("Sem consolidação: só a produção é copiada do Prometheus."),
})

/** Ambiente da descoberta: o pedido ou, sem ele, um que o acesso inclua. */
export const discoveryEnvironment = (scope: ObservabilityScope, requested?: ObservabilityEnvironment): ObservabilityEnvironment =>
    requested ?? (scope.kind !== "grant" || scope.environments.includes("production") ? "production" : scope.environments[0])

/**
 * Projetos cadastrados e os alvos que o Prometheus descobriu. Cadastro não comprova coleta: cada fonte tem a própria situação.
 * Numa concessão valem o ambiente e o período dela: a versão e as verificações de fora não aparecem.
 */
export async function listProjects(scope: ObservabilityScope, environment: ObservabilityEnvironment, now: number): Promise<ProjectDto[]> {
    const range = scopeRange(scope, now)
    const inRange = <T extends { checkedAt: string | null }>(signal: T): T | SignalDto => {
        const at = signal.checkedAt ? Date.parse(signal.checkedAt) : null
        return range && at !== null && (at < range.from || at >= range.to) ? { state: "unchecked", message: "A última verificação está fora do período deste acesso.", checkedAt: null } : signal
    }
    const states = environment === "production" ? await ObservabilityState.find({ environment }).lean<IObservabilityState[]>() : []
    const known = TELEMETRY_PROJECTS.map(({ id, name }) => ({ id, name, mapped: true }))
    const discovered = states.filter(({ project }) => !known.some(({ id }) => id === project)).map(({ project }) => ({ id: project, name: project, mapped: false }))
    const visible = [...known, ...discovered].filter(({ id }) => scope.kind !== "grant" || scope.projects.includes(id))
    return Promise.all(
        visible.map(async ({ id, name, mapped }): Promise<ProjectDto> => {
            const state = states.find(({ project }) => project === id)
            return {
                id,
                name,
                mapped,
                ...(environment === "production"
                    ? {
                          prometheus: inRange(signalOf(state?.prometheus)),
                          umami: mapped ? inRange(signalOf(state?.umami)) : missing("Projeto sem site cadastrado no Opex."),
                          instrumentation: instrumentationOf(id),
                          collection: inRange(collectionOf(state, mapped, now)),
                      }
                    : unmeasured(id)),
                release: mapped ? await ReleaseHistory.current(id, environment, now, range) : null,
            }
        }),
    )
}
