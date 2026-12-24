import { prometheusReader, TelemetrySourceError, umamiAccessOf, umamiReader, type PrometheusOperation, type PrometheusReader, type PrometheusScope } from "@nandobfer/integracoes/telemetria/integration/server"
import type { TelemetriaValues } from "@nandobfer/integracoes/telemetria/integration"
import { OPEX_PROJECT } from "@/features/observability/constants"
import { listObservedProjects, type ObservedProject } from "@/features/observability/server/registry"
import { dbConnect } from "@/lib/db"
import { TelemetryProject, TelemetryRelease, TelemetryRollup, TelemetrySource, type ITelemetryProject, type ITelemetryRelease, type ITelemetryRollup, type ITelemetrySource, type PrometheusOperationCount } from "@/lib/db/models/Telemetry"
import { getIntegrationConfig } from "@/lib/integrations/runtime"
import { publishAppEvent } from "@/lib/pusher/channels"
import { telemetryEnvironment } from "@/lib/telemetry/production"
import { TELEMETRY_CATALOG } from "../catalog"
import { COVERAGE_DAYS, DIAGNOSTICS_HOURS, TELEMETRY_UPDATED_EVENT, UMAMI_RELEASES_LIMIT } from "../constants"
import { releaseRanges, type ReleaseRange } from "./release-ranges"

const save = (project: ObservedProject, change: Partial<ITelemetryProject>) => TelemetryProject.updateOne({ _id: project.id }, { $set: { name: project.name, ...change } }, { upsert: true })

/** Só a produção: o mesmo Prometheus pode coletar um teste do projeto, e os dois não se somam. */
const scopeOf = (project: ObservedProject): PrometheusScope => ({ project: project.id, environment: "production" })

function countsOf(rows: readonly PrometheusOperation[]): PrometheusOperationCount[] {
    const totals = new Map<string, PrometheusOperationCount>()
    for (const { operation, outcome, count } of rows) {
        const total = totals.get(operation) ?? { operation, count: 0, errors: 0 }
        total.count += count
        if (outcome === "error") total.errors += count
        totals.set(operation, total)
    }
    return [...totals.values()].map(({ operation, count, errors }) => ({ operation, count: Math.round(count), errors: Math.round(errors) }))
}

const serverOperations = new Set<string>(TELEMETRY_CATALOG.operations.flatMap(({ name, side }) => (side === "server" ? [name] : [])))

/** Operações que geram evento no Umami, só quando concluídas. */
const eventOperations = TELEMETRY_CATALOG.operations.flatMap(({ name, event }) => (event ? [name] : []))

const diagnosticsStart = (endAt: number) => endAt - DIAGNOSTICS_HOURS * 3_600_000

/** Intervalos das versões do Opex no período do diagnóstico. Só ele registra as próprias versões. */
async function opexRanges(endAt: number): Promise<ReleaseRange[]> {
    const releases = await TelemetryRelease.find({ environment: "production" }).lean<ITelemetryRelease[]>()
    return releaseRanges(releases, diagnosticsStart(endAt), endAt)
}

/** Versões que o Prometheus consegue separar no período. */
const buildsOf = (ranges: readonly ReleaseRange[]) => [...new Set(ranges.flatMap(({ builds }) => builds))]

/**
 * Versões consultadas no Umami. A `tag` leva o build inteiro, então vale qualquer aba com medições no período, por mais antiga
 * que seja. As vagas são, nesta ordem: do build no ar, dos builds com evento a conferir (primeiro os que estiveram no ar no
 * período, depois as abas antigas, da medição mais nova para a mais velha) e dos outros, do mais recente para o mais antigo.
 */
async function umamiBuilds(ranges: readonly ReleaseRange[], endAt: number): Promise<string[]> {
    const measured = await TelemetryRollup.find({ environment: "production", kind: "operation", operation: { $in: eventOperations }, outcome: "ok", hour: { $gt: new Date(diagnosticsStart(endAt)) } })
        .select({ buildId: 1, lastAt: 1 })
        .sort({ lastAt: -1 })
        .lean<Pick<ITelemetryRollup, "buildId">[]>()
    const withEvent = measured.flatMap(({ buildId }) => buildId ?? [])
    const newestFirst = [...ranges].reverse()
    const published = newestFirst.map(({ buildId }) => buildId)
    return [...new Set([...published.slice(0, 1), ...published.filter((buildId) => withEvent.includes(buildId)), ...withEvent, ...buildsOf(newestFirst)])].slice(0, UMAMI_RELEASES_LIMIT)
}

/**
 * Contagens de cada versão. As operações do servidor são do build no ar no intervalo; as do navegador, do build da aba, que o
 * servidor informou pela idade em relação ao dele. `buildId: null` reúne o que chegou sem versão identificável.
 *
 * O Prometheus não devolve a série de um intervalo com menos de duas coletas. O zero só vale se todos os intervalos em que a
 * versão poderia aparecer tiverem a série; senão, a operação fica fora da lista.
 */
async function countsByRelease(reader: PrometheusReader, scope: PrometheusScope, ranges: readonly ReleaseRange[]) {
    const found = await Promise.all(
        ranges.map(async ({ buildId, builds, startAt, endAt }) => {
            const range = { startAt, endAt }
            const [all, browser] = await Promise.all([reader.operations(scope, range), reader.operationsByReleaseAge(scope, range)])
            const server = all.filter(({ operation }) => serverOperations.has(operation)).map((row) => ({ buildId: buildId as string | null, row }))
            return { buildId, builds, rows: [...server, ...browser.map((row) => ({ buildId: row.age === null ? null : (builds[row.age] ?? null), row }))] }
        }),
    )
    const releases = buildsOf(ranges).map((buildId) => ({
        buildId: buildId as string | null,
        operations: TELEMETRY_CATALOG.operations.flatMap(({ name, side }) => {
            const possible = found.filter((range) => (side === "server" ? range.buildId === buildId : range.builds.includes(buildId)))
            const series = possible.map(({ rows }) => rows.filter((item) => item.buildId === buildId && item.row.operation === name).map(({ row }) => row))
            const counts = countsOf(series.flat())
            return series.every((rows) => rows.length > 0) ? counts : counts.filter(({ count }) => count > 0)
        }),
    }))
    const unidentified = countsOf(found.flatMap(({ rows }) => rows.filter(({ buildId, row }) => buildId === null && row.count > 0).map(({ row }) => row)))
    return unidentified.length > 0 ? [...releases, { buildId: null, operations: unidentified }] : releases
}

async function discoverPrometheus(values: TelemetriaValues, checkedAt: Date, projects: readonly ObservedProject[], ranges: readonly ReleaseRange[]): Promise<void> {
    const reader = prometheusReader(values.prometheusUrl)
    const targets = await reader.targets()
    const endAt = checkedAt.getTime()
    const startAt = diagnosticsStart(endAt)
    const found = await Promise.all(
        projects.map(async (project) => {
            const scope = scopeOf(project)
            const registered = targets.filter((item) => item.project === scope.project && item.environment === scope.environment)
            const target = registered.find(({ up }) => up) ?? registered[0]
            if (!target) return { project, prometheus: null }
            const enabled = await reader.collectionEnabled(scope)
            const sdk = enabled !== null
            const [operations, releases] = sdk ? await Promise.all([reader.operations(scope, { startAt, endAt }).then(countsOf), project.id === OPEX_PROJECT ? countsByRelease(reader, scope, ranges) : []]) : [[], []]
            return { project, prometheus: { up: target.up, lastScrapeAt: target.lastScrapeAt ? new Date(target.lastScrapeAt) : null, sdk, enabled, operations, releases, checkedAt } }
        }),
    )
    await Promise.all(found.map(({ project, prometheus }) => save(project, { prometheus })))
}

async function discoverUmami(values: TelemetriaValues, checkedAt: Date, projects: readonly ObservedProject[], ranges: readonly ReleaseRange[]): Promise<void> {
    const reader = umamiReader(umamiAccessOf(values))
    const websites = await reader.websites()
    const endAt = checkedAt.getTime()
    const startAt = endAt - COVERAGE_DAYS * 86_400_000
    const found = await Promise.all(
        projects.map(async (project) => {
            const website = websites.find((item) => (project.doc.website ? item.id === project.doc.website.id : project.doc.websiteHint !== null && item.domain === project.doc.websiteHint))
            if (!website) return { project, umami: null }
            // O Opex envia o build da aba como `tag`. Por versão vale o período do diagnóstico, para comparar com as medições.
            const builds = project.id === OPEX_PROJECT ? await umamiBuilds(ranges, endAt) : []
            const [pageviews, events, releases] = await Promise.all([
                reader.pageviews(website.id, startAt, endAt),
                reader.events(website.id, startAt, endAt),
                Promise.all(builds.map(async (buildId) => ({ buildId, events: await reader.eventsByTag(website.id, buildId, diagnosticsStart(endAt), endAt) }))),
            ])
            return { project, umami: { websiteId: website.id, domain: website.domain, pageviews, events, releases, checkedAt } }
        }),
    )
    await Promise.all(found.map(({ project, umami }) => save(project, { umami })))
}

/** Verifica uma fonte. A falha registra o motivo e mantém a última leitura dos projetos. */
async function check(source: "prometheus" | "umami", checkedAt: Date, run: () => Promise<void>): Promise<void> {
    let result: Pick<ITelemetrySource, "state" | "message"> = { state: "ok", message: null }
    try {
        await run()
    } catch (error) {
        if (!(error instanceof TelemetrySourceError)) throw error
        result = { state: error.kind, message: error.message }
    }
    await TelemetrySource.updateOne({ _id: `${telemetryEnvironment()}|${source}` }, { $set: { ...result, checkedAt } }, { upsert: true })
}

/** "Verificar agora": lê o que o Prometheus e o Umami sabem de cada projeto. */
export async function discoverTelemetry(now = new Date()): Promise<void> {
    await dbConnect()
    const [values, projects, ranges] = await Promise.all([getIntegrationConfig("telemetria"), listObservedProjects(), opexRanges(now.getTime())])
    await Promise.all([check("prometheus", now, () => discoverPrometheus(values, now, projects, ranges)), check("umami", now, () => discoverUmami(values, now, projects, ranges))])
    await publishAppEvent(TELEMETRY_UPDATED_EVENT, { environment: telemetryEnvironment() })
}
