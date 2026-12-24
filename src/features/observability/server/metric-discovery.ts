import { TELEMETRY_OPERATION_METRIC } from "@nandobfer/integracoes/telemetria"
import { TelemetrySourceError, umamiAccessOf, umamiReader } from "@nandobfer/integracoes/telemetria/integration/server"
import { Environment } from "@/features/environments/server/models"
import { listGithubRepos } from "@/features/github/server/lookups"
import { DomainError } from "@/lib/api/route"
import { dbConnect } from "@/lib/db"
import { AgenticCentral } from "@/lib/db/models/Agentic"
import { ObservabilityProject, ObservabilityState } from "@/lib/db/models/Observability"
import { Project } from "@/lib/db/models/Project"
import { getIntegrationConfig } from "@/lib/integrations/runtime"
import { isRuntimeMetric, suggestGroups, withDurationSums } from "../logic/suggest"
import { isSdkMetric } from "../metric-types"
import { observabilityProjectSchema } from "../schemas"
import type { EnvironmentOptionDto, ObservabilitySourcesDto, ProjectMetricsDto, SourceListDto, TargetDto } from "../types"
import { observabilityReader, withPrometheusSlot } from "./prometheus-source"

/** O que dá para escolher no cadastro de um projeto. Uma fonte fora do ar não esconde as outras. */

/** Falha de leitura vira aviso; qualquer outra é defeito e sobe. */
async function sourceList<T>(read: () => Promise<T[]>, fallback: () => Promise<T[]> = async () => []): Promise<SourceListDto<T>> {
    try {
        return { state: "ok", message: null, items: await read() }
    } catch (error) {
        if (!(error instanceof TelemetrySourceError)) throw error
        return { state: "unavailable", message: error.message, items: await fallback() }
    }
}

export async function listWebsites() {
    const websites = await umamiReader(umamiAccessOf(await getIntegrationConfig("telemetria"))).websites()
    return websites.map(({ id, name, domain }) => ({ id, name, domain: domain ?? name })).sort((a, b) => a.name.localeCompare(b.name, "pt-BR"))
}

export async function listTargets(): Promise<SourceListDto<TargetDto>> {
    const registered = new Set((await ObservabilityProject.find().select({ _id: 1 }).lean<{ _id: string }[]>()).map(({ _id }) => _id))
    const toDto = (project: string, up: boolean | null): TargetDto => ({ project, up, registered: registered.has(project) })
    return sourceList(
        async () => {
            const reader = await observabilityReader()
            const targets = (await withPrometheusSlot(() => reader.targets())).filter(({ project, environment }) => environment === "production" && observabilityProjectSchema.safeParse(project).success)
            return [...new Set(targets.map(({ project }) => project))].sort().map((project) => toDto(project, targets.some((target) => target.project === project && target.up)))
        },
        // Com a fonte fora do ar, valem os últimos alvos vistos.
        async () => (await ObservabilityState.find({ environment: "production" }).select({ project: 1 }).lean<{ project: string }[]>()).map(({ project }) => toDto(project, null)).sort((a, b) => a.project.localeCompare(b.project)),
    )
}

async function listEnvironments(): Promise<EnvironmentOptionDto[]> {
    const environments = await Environment.find().select({ name: 1, slug: 1, projectId: 1, "source.kind": 1, "source.centralId": 1 }).sort({ name: 1 }).lean<{ _id: unknown; name: string; slug: string; projectId?: string | null; source: { kind: string; centralId?: string } }[]>()
    const [centrals, projects] = await Promise.all([
        AgenticCentral.find({ _id: { $in: environments.flatMap(({ source }) => source.centralId ?? []) } }).select({ projectId: 1 }).lean<{ _id: unknown; projectId?: string | null }[]>(),
        Project.find().select({ repo: 1 }).lean<{ _id: unknown; repo: string }[]>(),
    ])
    return environments.map(({ _id, name, slug, projectId, source }) => {
        const owner = source.kind === "central" ? centrals.find((central) => String(central._id) === source.centralId)?.projectId : projectId
        return { id: String(_id), name, slug, repository: projects.find((project) => String(project._id) === String(owner))?.repo ?? null }
    })
}

async function listRepositories(): Promise<string[]> {
    const linked = (await Project.find().select({ repo: 1 }).lean<{ repo: string }[]>()).map(({ repo }) => repo)
    let visible: string[] = []
    try {
        visible = (await listGithubRepos()).map(({ fullName }) => fullName)
    } catch (error) {
        // Sem o GitHub, ficam os repositórios já vinculados.
        if (!(error instanceof DomainError)) throw error
    }
    return [...new Set([...linked, ...visible].map((repository) => repository.toLowerCase()))].sort()
}

export async function listObservabilitySources(): Promise<ObservabilitySourcesDto> {
    await dbConnect()
    const [targets, websites, environments, repositories] = await Promise.all([listTargets(), sourceList(listWebsites), listEnvironments(), listRepositories()])
    return { targets, websites, environments, repositories }
}

/** Métricas que o projeto expõe, sem as do SDK. Lança `TelemetrySourceError` com o Prometheus fora do ar. */
export async function discoverMetrics(project: string, signal?: AbortSignal): Promise<ProjectMetricsDto> {
    const reader = await observabilityReader()
    const { metrics, truncated } = await withPrometheusSlot(() => reader.metrics({ project, environment: "production" }, signal), signal)
    const own = withDurationSums(metrics.filter(({ name }) => !isSdkMetric(name))).sort((a, b) => Number(isRuntimeMetric(a.name)) - Number(isRuntimeMetric(b.name)))
    return { project, metrics: own, truncated, sdk: metrics.some(({ name }) => name.startsWith(TELEMETRY_OPERATION_METRIC)), suggested: suggestGroups(own) }
}

export async function getProjectMetrics(project: string): Promise<ProjectMetricsDto> {
    await dbConnect()
    try {
        return await discoverMetrics(project)
    } catch (error) {
        if (!(error instanceof TelemetrySourceError)) throw error
        throw new DomainError(503, `Não foi possível ler as métricas: ${error.message}`, "SOURCE_UNAVAILABLE")
    }
}
