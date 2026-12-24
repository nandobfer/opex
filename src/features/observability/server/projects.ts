import { ObservabilityState, type IObservabilitySignal, type IObservabilityState } from "@/lib/db/models/Observability"
import { HOUR_MS, OPEX_PROJECT, type ObservabilityEnvironment } from "../constants"
import type { ProjectDto, SignalDto } from "../types"
import { listObservedProjects, type ObservedProject } from "./registry"
import { ReleaseHistory } from "./releases"
import { scopeRange, type ObservabilityScope } from "./scope"

/** Acima disto sem fechar horas, a rotina está parada ou falhando. */
const LATE_MS = 3 * HOUR_MS

const missing = (message: string): SignalDto => ({ state: "missing", message, checkedAt: null })

const signalOf = (signal: IObservabilitySignal | null | undefined): SignalDto =>
    signal ? { state: signal.state, message: signal.message, checkedAt: signal.checkedAt ? new Date(signal.checkedAt).toISOString() : null } : { state: "unchecked", message: "Ainda não verificado. A rotina roda a cada 15 minutos.", checkedAt: null }

const NOT_REGISTERED = "O projeto ainda não está cadastrado no Opex."

function instrumentationOf(project: ObservedProject | undefined): SignalDto {
    if (!project) return missing(NOT_REGISTERED)
    if (project.id === OPEX_PROJECT) return { state: "ok", message: "Operações do SDK e métricas da API.", checkedAt: null }
    const { groups, sdk } = project
    if (sdk) return { state: "ok", message: groups.length ? "Operações do SDK e métricas próprias do projeto." : "Operações do SDK.", checkedAt: null }
    if (groups.length === 0) return missing("Nenhuma métrica escolhida e nenhuma operação do SDK encontrada. Edite o projeto para escolher.")
    const absent = [...(groups.some(({ operationLabel }) => operationLabel) ? [] : ["operações"]), ...(groups.some(({ histogram, durationSum }) => histogram || durationSum) ? [] : ["tempo"]), ...(groups.some(({ histogram }) => histogram) ? [] : ["percentis"])]
    return { state: "partial", message: `Métricas próprias do projeto, sem o SDK${absent.length ? `. Faltam: ${absent.join(", ")}` : ""}.`, checkedAt: null }
}

/** De onde vêm as versões e as entregas. O deploy do Opex sai pelo GitHub Actions: as versões dele vêm da própria telemetria. */
function deliveriesOf(project: ObservedProject | undefined): SignalDto {
    if (!project) return missing(NOT_REGISTERED)
    const { doc: { environmentId }, repository } = project
    const versions = project.id === OPEX_PROJECT || environmentId !== null
    if (versions && repository) return { state: "ok", message: `Versões e entregas de ${repository}.`, checkedAt: null }
    if (repository) return missing("Sem ambiente do Opex: as medições ficam sem versão.")
    return missing(versions ? "Sem repositório: não dá para saber o que cada versão trouxe." : "Sem ambiente e sem repositório: as medições ficam sem versão e sem entregas.")
}

function collectionOf(state: IObservabilityState | undefined, project: ObservedProject | undefined, now: number): SignalDto {
    if (!project?.measured) return missing("Sem consolidação: o projeto não tem métricas escolhidas.")
    if (project.archivedAt) return missing("Parada: o projeto está arquivado. O histórico continua disponível.")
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
    instrumentation: project === OPEX_PROJECT ? ({ state: "partial", message: "Só as operações do SDK.", checkedAt: null } satisfies SignalDto) : missing("Só a produção deste projeto é medida."),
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
    const observed = await listObservedProjects({ archived: true })
    const known = observed.map((project) => ({ id: project.id, name: project.name, project }))
    const discovered = states.filter(({ project }) => !known.some(({ id }) => id === project)).map(({ project }) => ({ id: project, name: project, project: undefined }))
    const visible = [...known, ...discovered].filter(({ id }) => scope.kind !== "grant" || scope.projects.includes(id))
    return Promise.all(
        visible.map(async ({ id, name, project }): Promise<ProjectDto> => {
            const state = states.find((item) => item.project === id)
            return {
                id,
                name,
                mapped: project !== undefined,
                archivedAt: project?.archivedAt ? new Date(project.archivedAt).toISOString() : null,
                deliveries: deliveriesOf(project),
                ...(environment === "production"
                    ? {
                          prometheus: inRange(signalOf(state?.prometheus)),
                          umami: project ? inRange(signalOf(state?.umami)) : missing(NOT_REGISTERED),
                          instrumentation: instrumentationOf(project),
                          collection: inRange(collectionOf(state, project, now)),
                      }
                    : unmeasured(id)),
                release: project ? await ReleaseHistory.current(id, environment, now, range) : null,
            }
        }),
    )
}
