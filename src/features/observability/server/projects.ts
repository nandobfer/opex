import { TELEMETRY_PROJECTS } from "@/features/telemetry/constants"
import { ObservabilityState, type IObservabilitySignal, type IObservabilityState } from "@/lib/db/models/Observability"
import { HOUR_MS } from "../constants"
import { PROJECT_METRICS } from "../project-metrics"
import type { ProjectDto, SignalDto } from "../types"
import { ReleaseHistory } from "./releases"
import type { ObservabilityScope } from "./scope"

/** Acima disto sem fechar horas, a rotina está parada ou falhando. */
const LATE_MS = 3 * HOUR_MS

const signalOf = (signal: IObservabilitySignal | null | undefined): SignalDto =>
    signal ? { state: signal.state, message: signal.message, checkedAt: signal.checkedAt ? new Date(signal.checkedAt).toISOString() : null } : { state: "unchecked", message: "Ainda não verificado. A rotina roda a cada 15 minutos.", checkedAt: null }

function instrumentationOf(project: string): SignalDto {
    const groups = PROJECT_METRICS[project]
    if (!groups) return { state: "missing", message: "O Opex ainda não conhece as métricas deste projeto.", checkedAt: null }
    if (project === "opex") return { state: "ok", message: "Operações do SDK e métricas da API.", checkedAt: null }
    const missing = [...(groups.some(({ operationLabel }) => operationLabel) ? [] : ["operações"]), ...(groups.some(({ histogram, durationSum }) => histogram || durationSum) ? [] : ["tempo"]), ...(groups.some(({ histogram }) => histogram) ? [] : ["percentis"])]
    return { state: "partial", message: `Métricas próprias do projeto, sem o SDK${missing.length ? `. Faltam: ${missing.join(", ")}` : ""}.`, checkedAt: null }
}

function collectionOf(state: IObservabilityState | undefined, mapped: boolean, now: number): SignalDto {
    if (!mapped) return { state: "missing", message: "Sem consolidação: o projeto não tem métricas mapeadas.", checkedAt: null }
    const checkedAt = state?.lastRunAt?.toISOString() ?? null
    if (state?.lastError) return { state: "unavailable", message: state.lastError, checkedAt }
    if (!state?.consolidatedUntil) return { state: "unchecked", message: "O histórico ainda não foi consolidado.", checkedAt }
    if (now - state.consolidatedUntil.getTime() > LATE_MS) return { state: "partial", message: "A consolidação está atrasada. Confira a rotina em Integrações › Crons.", checkedAt }
    return { state: "ok", message: "Histórico em dia.", checkedAt }
}

/** Projetos cadastrados e os alvos que o Prometheus descobriu. Cadastro não comprova coleta: cada fonte tem a própria situação. */
export async function listProjects(scope: ObservabilityScope, now: number): Promise<ProjectDto[]> {
    const states = await ObservabilityState.find({ environment: "production" }).lean<IObservabilityState[]>()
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
                prometheus: signalOf(state?.prometheus),
                umami: mapped ? signalOf(state?.umami) : { state: "missing", message: "Projeto sem site cadastrado no Opex.", checkedAt: null },
                instrumentation: instrumentationOf(id),
                collection: collectionOf(state, mapped, now),
                release: mapped ? await ReleaseHistory.current(id) : null,
            }
        }),
    )
}
