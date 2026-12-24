import { TelemetrySourceError, umamiAccessOf, umamiReader } from "@nandobfer/integracoes/telemetria/integration/server"
import { EnvironmentDeploy } from "@/features/environments/server/models"
import { GithubError, githubGetWithPublicFallback } from "@/features/github/client"
import { dbConnect } from "@/lib/db"
import type { IObservabilityProject } from "@/lib/db/models/Observability"
import { getIntegrationConfig } from "@/lib/integrations/runtime"
import { telemetry } from "@/lib/telemetry/server"
import { DAY_MS, OPEX_PROJECT } from "../constants"
import { formatMoment } from "../format"
import { resolveGroups, unclassifiedValues } from "../logic/groups"
import { groupByOperation, operationDto } from "../logic/merge"
import { OTHER_FEATURE } from "../metric-types"
import type { CheckObservabilityProjectValues } from "../project-schemas"
import type { ProjectCheckDto, SourceCheckDto } from "../types"
import { hydrate } from "./history"
import { discoverMetrics } from "./metric-discovery"
import { collectSegments, observabilityReader } from "./prometheus-source"
import { findObservedProject, ObservedProject } from "./registry"
import { applyNames, identifyGroups } from "./registry-write"

/** Conferência antes de salvar: lê as últimas 24 horas pela mesma função da rotina e não grava nada. */

async function checkPrometheus({ project, groups: inputs }: CheckObservabilityProjectValues, from: number, to: number): Promise<NonNullable<ProjectCheckDto["prometheus"]>> {
    const empty = { operations: [], sdk: false, issues: [], warnings: [], unclassified: [] }
    try {
        const [observed, { metrics, sdk }] = await Promise.all([findObservedProject(project), discoverMetrics(project)])
        const { ids, previous, unknown } = identifyGroups(inputs, observed)
        const { groups, issues: refused, warnings } = resolveGroups(inputs, ids, previous, metrics)
        const issues = [...unknown, ...refused]
        const broken = new Set(issues.map(({ path }) => path[1]))
        const valid = groups.filter((_, index) => !broken.has(index))
        const base = { sdk, issues, warnings, unclassified: unclassifiedValues(inputs, metrics) }
        const readsSdk = sdk && project !== OPEX_PROJECT
        if (valid.length === 0 && !readsSdk) {
            const message = issues.length > 0 ? "Corrija as métricas marcadas para ver a amostra." : project === OPEX_PROJECT ? "Só as operações do SDK, que o Opex lê do próprio banco." : "Nenhuma métrica escolhida: não há uso, erros nem tempo para mostrar."
            return { ...empty, ...base, state: project === OPEX_PROJECT && issues.length === 0 ? "ok" : "missing", message }
        }
        const doc: IObservabilityProject = {
            ...(observed?.doc ?? ({ _id: project, name: project } as IObservabilityProject)),
            ...applyNames(observed?.doc ?? { operations: [], features: [{ id: OTHER_FEATURE, label: "Outros" }] }, inputs.map(({ names }, index) => ({ group: ids[index], names }))),
            mappings: [{ effectiveFrom: null, groups: valid, at: new Date(to), by: "" }],
            sdk: readsSdk ? (observed?.doc.sdk ?? { since: new Date(to), operations: [] }) : null,
        }
        const sample = new ObservedProject(doc)
        const [segment] = await collectSegments(await observabilityReader(), sample, [{ startAt: from, endAt: to, releaseId: null }])
        const operations = groupByOperation(segment.rows.map((row) => hydrate(sample, row))).map(operationDto).sort((a, b) => b.count - a.count)
        const result = (state: SourceCheckDto["state"], message: string) => ({ ...base, operations, state, message })
        if (segment.missing.length > 0) return result(operations.length > 0 ? "partial" : "missing", `O alvo respondeu, mas sem ${segment.missing.join(", ")} nas últimas 24 horas.`)
        if (operations.length === 0) return segment.coverage > 0 ? result("ok", "O alvo respondeu e não houve uso nas últimas 24 horas.") : result("unavailable", "O alvo não respondeu nas últimas 24 horas.")
        if (issues.length > 0) return result("partial", "A amostra não inclui as métricas marcadas com problema.")
        return segment.coverage < 0.9 ? result("partial", `Coleta parcial nas últimas 24 horas: ${Math.round(segment.coverage * 100)}% do período.`) : result("ok", "É isto que será gravado a cada hora.")
    } catch (error) {
        if (!(error instanceof TelemetrySourceError)) throw error
        return { ...empty, state: "unavailable", message: error.message }
    }
}

async function checkUmami(websiteId: string | null, from: number, to: number): Promise<NonNullable<ProjectCheckDto["umami"]>> {
    const empty = { pageviews: 0, events: [] }
    if (!websiteId) return { ...empty, state: "missing", message: "Sem site: o painel fica sem visitas e eventos." }
    try {
        const reader = umamiReader(umamiAccessOf(await getIntegrationConfig("telemetria")))
        const website = (await reader.websites()).find(({ id }) => id === websiteId)
        if (!website) return { ...empty, state: "missing", message: "Este site não existe mais no Umami." }
        const [pageviews, events] = await Promise.all([reader.pageviews(websiteId, from, to), reader.events(websiteId, from, to)])
        return { pageviews, events: events.slice(0, 10), state: "ok", message: pageviews > 0 ? `${website.domain ?? website.name} respondeu.` : `${website.domain ?? website.name} respondeu, sem visitas nas últimas 24 horas.` }
    } catch (error) {
        if (!(error instanceof TelemetrySourceError)) throw error
        return { ...empty, state: "unavailable", message: error.message }
    }
}

async function checkReleases({ project, environmentId, repository }: CheckObservabilityProjectValues): Promise<Pick<ProjectCheckDto, "versions" | "repository">> {
    const deploy = environmentId
        ? await EnvironmentDeploy.findOne({ environmentId, kind: { $in: ["deploy", "move"] }, status: "success", commit: { $ne: null }, finishedAt: { $ne: null } }).select({ commit: 1, version: 1, finishedAt: 1 }).sort({ finishedAt: -1 }).lean()
        : null
    const versions = ((): SourceCheckDto => {
        if (project === OPEX_PROJECT) return { state: "ok", message: "As versões do Opex vêm da própria telemetria." }
        if (!environmentId) return { state: "missing", message: "Sem ambiente: as medições ficam sem versão." }
        if (!deploy?.commit || !deploy.finishedAt) return { state: "partial", message: "O ambiente ainda não tem um deploy concluído com commit." }
        return { state: "ok", message: `No ar: ${deploy.version ? `${deploy.version} (${deploy.commit.slice(0, 7)})` : deploy.commit.slice(0, 7)}, desde ${formatMoment(deploy.finishedAt.toISOString())}.` }
    })()
    if (!repository) return { versions, repository: { state: "missing", message: "Sem repositório: não dá para saber o que cada versão trouxe." } }
    try {
        if (deploy?.commit) await githubGetWithPublicFallback(`/repos/${repository}/commits/${deploy.commit}`)
        else await githubGetWithPublicFallback(`/repos/${repository}`)
        return { versions, repository: { state: "ok", message: deploy?.commit ? "A versão no ar está neste repositório." : "Repositório encontrado no GitHub." } }
    } catch (error) {
        if (!(error instanceof GithubError)) throw error
        return { versions, repository: { state: error.code === "NOT_FOUND" ? "missing" : "unavailable", message: error.code === "NOT_FOUND" && deploy?.commit ? "A versão no ar não está neste repositório, ou o token do GitHub não o alcança." : error.message } }
    }
}

export async function checkObservabilityProject(input: CheckObservabilityProjectValues, now = Date.now()): Promise<ProjectCheckDto> {
    await dbConnect()
    return telemetry.measure("observability.project.check", async () => {
        const to = Math.floor(now / 60_000) * 60_000
        const from = to - DAY_MS
        const asked = new Set(input.parts)
        const [prometheus, umami, releases] = await Promise.all([asked.has("prometheus") ? checkPrometheus(input, from, to) : null, asked.has("umami") ? checkUmami(input.websiteId, from, to) : null, asked.has("releases") ? checkReleases(input) : null])
        return { window: { from: new Date(from).toISOString(), to: new Date(to).toISOString() }, prometheus, umami, versions: releases?.versions ?? null, repository: releases?.repository ?? null }
    })
}
