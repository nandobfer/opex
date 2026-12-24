import { prometheusReader, TelemetrySourceError, umamiAccessOf, umamiReader } from "@nandobfer/integracoes/telemetria/integration/server"
import type { TelemetriaValues } from "@nandobfer/integracoes/telemetria/integration"
import { dbConnect } from "@/lib/db"
import { TelemetryProject, TelemetrySource, type ITelemetryProject, type ITelemetrySource } from "@/lib/db/models/Telemetry"
import { getIntegrationConfig } from "@/lib/integrations/runtime"
import { publishAppEvent } from "@/lib/pusher/channels"
import { telemetryEnvironment } from "@/lib/telemetry/production"
import { COVERAGE_DAYS, DIAGNOSTICS_HOURS, TELEMETRY_PROJECTS, TELEMETRY_UPDATED_EVENT, type TelemetryProjectDef } from "../constants"

const save = (project: TelemetryProjectDef, change: Partial<ITelemetryProject>) => TelemetryProject.updateOne({ _id: project.id }, { $set: { name: project.name, ...change } }, { upsert: true })

async function discoverPrometheus(values: TelemetriaValues, checkedAt: Date): Promise<void> {
    const reader = prometheusReader(values.prometheusUrl)
    const targets = await reader.targets()
    const found = await Promise.all(
        TELEMETRY_PROJECTS.map(async (project) => {
            const target = targets.find((item) => item.project === project.id && item.environment === "production")
            if (!target) return { project, prometheus: null }
            const enabled = await reader.collectionEnabled(project.id)
            const totals = new Map<string, number>()
            for (const { operation, count } of enabled === null ? [] : await reader.operations(project.id, DIAGNOSTICS_HOURS)) totals.set(operation, (totals.get(operation) ?? 0) + count)
            const operations = [...totals].map(([operation, count]) => ({ operation, count: Math.round(count) }))
            return { project, prometheus: { up: target.up, lastScrapeAt: target.lastScrapeAt ? new Date(target.lastScrapeAt) : null, sdk: enabled !== null, enabled, operations, checkedAt } }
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
