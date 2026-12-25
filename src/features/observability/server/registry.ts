import { TELEMETRY_CATALOG, TELEMETRY_FEATURE_LABELS } from "@/features/telemetry/catalog"
import { DomainError } from "@/lib/api/route"
import { ObservabilityProject, type IObservabilityProject } from "@/lib/db/models/Observability"
import { OPEX_PROJECT } from "../constants"
import { mappingAt, type MappingVersion } from "../logic/mapping"
import { OTHER_FEATURE, SDK_GROUP, type MetricGroup, type MetricLayer } from "../metric-types"

/**
 * Cadastro dos projetos: a fonte única de quem lê (telas, rotina, telemetria, vínculos, épicos e agentes). Carregado a cada
 * consulta, sem cache entre processos: uma edição vale na leitura seguinte.
 */

export interface OperationInfo {
    feature: string
    featureLabel: string
    label: string
}

export class ObservedProject {
    readonly id: string
    readonly name: string
    readonly archivedAt: Date | null
    readonly repository: string | null
    /** Operações do SDK no Prometheus. Sempre nulo no Opex: lá elas vêm do MongoDB. */
    readonly sdk: IObservabilityProject["sdk"]
    private readonly names: ReadonlyMap<string, { feature: string; label: string }>
    private readonly features: ReadonlyMap<string, string>

    constructor(readonly doc: IObservabilityProject) {
        this.id = doc._id
        this.name = doc.name
        this.archivedAt = doc.archivedAt ?? null
        this.repository = doc.repository ?? null
        this.sdk = doc._id === OPEX_PROJECT ? null : (doc.sdk ?? null)
        this.names = new Map(doc.operations.map(({ operation, feature, label }) => [operation, { feature, label }]))
        this.features = new Map(doc.features.map(({ id, label }) => [id, label]))
    }

    /** O atual primeiro e os anteriores, de onde vieram as versões antigas. */
    get repositories(): string[] {
        return [...(this.repository ? [this.repository] : []), ...(this.doc.pastRepositories ?? [])]
    }

    get pauses() {
        return this.doc.pauses
    }

    /** Tem medições próprias a ler no Prometheus. */
    get measured(): boolean {
        return this.doc.mappings.length > 0 || this.sdk !== null
    }

    mappingAt(time: number): MappingVersion | null {
        return mappingAt(this.doc.mappings, time)
    }

    /** Mapeamento atual. */
    get groups(): MetricGroup[] {
        return this.mappingAt(Date.now())?.groups ?? []
    }

    get layers(): Set<MetricLayer> {
        return new Set<MetricLayer>([...this.groups.map(({ layer }) => layer), ...(this.sdk || this.id === OPEX_PROJECT ? (["operation"] as const) : [])])
    }

    featureLabel(feature: string): string {
        const known = this.features.get(feature) ?? (this.id === OPEX_PROJECT ? TELEMETRY_FEATURE_LABELS[feature] : undefined)
        return known ?? (feature === OTHER_FEATURE ? "Outros" : feature)
    }

    /** Nome, funcionalidade e texto atuais de uma operação gravada (`grupo.valor` ou nome do SDK). */
    describe(operation: string): OperationInfo {
        const info = (feature: string, label: string) => ({ feature, featureLabel: this.featureLabel(feature), label })
        const catalog = this.id === OPEX_PROJECT ? TELEMETRY_CATALOG.get(operation) : undefined
        if (catalog) return info(catalog.feature, catalog.label)
        const named = this.names.get(operation)
        if (named) return info(named.feature, named.label)
        const value = operation.slice(operation.indexOf(".") + 1)
        if (operation.startsWith(`${SDK_GROUP}.`)) return info(this.sdk?.operations.find((item) => item.value === value)?.feature ?? OTHER_FEATURE, value)
        return info(OTHER_FEATURE, value)
    }

    /** Operações com nome no cadastro ou no SDK, mesmo sem medições. */
    get namedOperations(): string[] {
        const current = new Set(this.groups.map(({ id }) => id))
        const own = [...this.names.keys()].filter((operation) => current.has(operation.slice(0, operation.indexOf("."))))
        return [...own, ...(this.sdk?.operations.map(({ value }) => `${SDK_GROUP}.${value}`) ?? [])]
    }
}

/** Projetos cadastrados, por nome. Os arquivados só vêm quando pedidos. */
export async function listObservedProjects({ archived = false }: { archived?: boolean } = {}): Promise<ObservedProject[]> {
    const docs = await ObservabilityProject.find(archived ? {} : { archivedAt: null }).lean<IObservabilityProject[]>()
    return docs.map((doc) => new ObservedProject(doc)).sort((a, b) => a.name.localeCompare(b.name, "pt-BR", { numeric: true }))
}

export async function findObservedProject(id: string): Promise<ObservedProject | null> {
    const doc = await ObservabilityProject.findById(id).lean<IObservabilityProject | null>()
    return doc ? new ObservedProject(doc) : null
}

export async function requireObservedProject(id: string): Promise<ObservedProject> {
    const project = await findObservedProject(id)
    if (!project) throw new DomainError(404, "Projeto não cadastrado na observabilidade", "UNKNOWN_PROJECT")
    return project
}

/** Projeto ativo ligado a um repositório (atalho do épico). */
export async function observedProjectOf(repository: string | null | undefined): Promise<{ id: string; name: string } | null> {
    if (!repository) return null
    const found = (await listObservedProjects()).find((project) => project.repository?.toLowerCase() === repository.toLowerCase())
    return found ? { id: found.id, name: found.name } : null
}
