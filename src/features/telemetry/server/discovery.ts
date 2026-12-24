import { prometheusReader, TelemetrySourceError, umamiAccessOf, umamiReader, type PrometheusOperation, type PrometheusReader, type PrometheusScope } from "@nandobfer/integracoes/telemetria/integration/server"
import type { TelemetriaValues } from "@nandobfer/integracoes/telemetria/integration"
import { dbConnect } from "@/lib/db"
import { TelemetryProject, TelemetryRelease, TelemetrySource, type ITelemetryProject, type ITelemetryRelease, type ITelemetrySource, type PrometheusOperationCount } from "@/lib/db/models/Telemetry"
import { getIntegrationConfig } from "@/lib/integrations/runtime"
import { publishAppEvent } from "@/lib/pusher/channels"
import { telemetryEnvironment } from "@/lib/telemetry/production"
import { TELEMETRY_CATALOG } from "../catalog"
import { COVERAGE_DAYS, DIAGNOSTICS_HOURS, TELEMETRY_PROJECTS, TELEMETRY_UPDATED_EVENT, type TelemetryProjectDef } from "../constants"
import { releaseRanges } from "./release-ranges"

const save = (project: TelemetryProjectDef, change: Partial<ITelemetryProject>) => TelemetryProject.updateOne({ _id: project.id }, { $set: { name: project.name, ...change } }, { upsert: true })

/** Só a produção: o mesmo Prometheus pode coletar um teste do projeto, e os dois não se somam. */
const scopeOf = (project: TelemetryProjectDef): PrometheusScope => ({ project: project.id, environment: "production" })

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

/**
 * Contagens de cada versão, somando os intervalos em que ela esteve no ar. Só o Opex registra as próprias versões. As
 * operações do navegador ficam fora: uma aba aberta antes do deploy mede com a versão antiga, e o Prometheus não sabe disso.
 */
async function countsByRelease(reader: PrometheusReader, project: TelemetryProjectDef, startAt: number, endAt: number) {
    if (project.id !== "opex") return []
    const releases = await TelemetryRelease.find({ environment: "production" }).lean<ITelemetryRelease[]>()
    const rows = await Promise.all(releaseRanges(releases, startAt, endAt).map(async ({ buildId, ...range }) => ({ buildId, rows: await reader.operations(scopeOf(project), range) })))
    return [...new Set(rows.map(({ buildId }) => buildId))].map((buildId) => ({ buildId, operations: countsOf(rows.filter((item) => item.buildId === buildId).flatMap((item) => item.rows).filter(({ operation }) => serverOperations.has(operation))) }))
}

async function discoverPrometheus(values: TelemetriaValues, checkedAt: Date): Promise<void> {
    const reader = prometheusReader(values.prometheusUrl)
    const targets = await reader.targets()
    const endAt = checkedAt.getTime()
    const startAt = endAt - DIAGNOSTICS_HOURS * 3_600_000
    const found = await Promise.all(
        TELEMETRY_PROJECTS.map(async (project) => {
            const scope = scopeOf(project)
            const registered = targets.filter((item) => item.project === scope.project && item.environment === scope.environment)
            const target = registered.find(({ up }) => up) ?? registered[0]
            if (!target) return { project, prometheus: null }
            const enabled = await reader.collectionEnabled(scope)
            const sdk = enabled !== null
            const [operations, releases] = sdk ? await Promise.all([reader.operations(scope, { startAt, endAt }).then(countsOf), countsByRelease(reader, project, startAt, endAt)]) : [[], []]
            return { project, prometheus: { up: target.up, lastScrapeAt: target.lastScrapeAt ? new Date(target.lastScrapeAt) : null, sdk, enabled, operations, releases, checkedAt } }
        }),
    )
    await Promise.all(found.map(({ project, prometheus }) => save(project, { prometheus })))
}

async function discoverUmami(values: TelemetriaValues, checkedAt: Date): Promise<void> {
    const reader = umamiReader(umamiAccessOf(values))
    const websites = await reader.websites()
    const endAt = checkedAt.getTime()
    const startAt = endAt - COVERAGE_DAYS * 86_400_000
    const found = await Promise.all(
        TELEMETRY_PROJECTS.map(async (project) => {
            const website = websites.find((item) => item.domain === project.domain)
            if (!website) return { project, umami: null }
            const [pageviews, events] = await Promise.all([reader.pageviews(website.id, startAt, endAt), reader.events(website.id, startAt, endAt)])
            return { project, umami: { websiteId: website.id, domain: website.domain, pageviews, events, checkedAt } }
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
    const values = await getIntegrationConfig("telemetria")
    await Promise.all([check("prometheus", now, () => discoverPrometheus(values, now)), check("umami", now, () => discoverUmami(values, now))])
    await publishAppEvent(TELEMETRY_UPDATED_EVENT, { environment: telemetryEnvironment() })
}
