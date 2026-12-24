import { bucketQuantile, TELEMETRY_BUCKETS, type TelemetryEnvironment, type TelemetryErrorType } from "@nandobfer/integracoes/telemetria"
import { dbConnect } from "@/lib/db"
import { TelemetryProject, TelemetryRelease, TelemetryRollup, TelemetrySource, type ITelemetryProject, type ITelemetryRelease, type ITelemetryRollup, type ITelemetrySource } from "@/lib/db/models/Telemetry"
import { telemetryEnvironment } from "@/lib/telemetry/production"
import { TELEMETRY_CATALOG } from "../catalog"
import { DIAGNOSTICS_HOURS } from "../constants"
import type { TelemetryDiagnosticsDto, TelemetryOperationDto, TelemetryTransportDto } from "../types"
import { savedTelemetrySettings } from "./settings"
import { appSource, iso, prometheusSource, umamiSource } from "./sources"

const HOUR_MS = 3_600_000

const sum = (docs: readonly ITelemetryRollup[], key: "count" | "estimated" | "totalMs" | "batches" | "dropped" | "failed" | "rejected" | "limited" | "sends" | "sendMs") => docs.reduce((total, doc) => total + (doc[key] ?? 0), 0)

const latest = (docs: readonly ITelemetryRollup[]) => docs.reduce<Date | null>((last, { lastAt }) => (last && last >= lastAt ? last : lastAt), null)

function operationDto(definition: (typeof TELEMETRY_CATALOG)["operations"][number], docs: readonly ITelemetryRollup[], project: ITelemetryProject | undefined): TelemetryOperationDto {
    const outcome = (value: string) => sum(docs.filter((doc) => doc.outcome === value), "count")
    const errors = new Map<TelemetryErrorType, number>()
    for (const doc of docs) if (doc.outcome === "error") errors.set(doc.errorType ?? "unknown", (errors.get(doc.errorType ?? "unknown") ?? 0) + (doc.count ?? 0))
    const buckets = [...TELEMETRY_BUCKETS, null].map((_, index) => docs.reduce((total, doc) => total + (doc.buckets?.[index] ?? 0), 0))
    const p95 = bucketQuantile(buckets, 0.95)
    const above = p95 === Number.POSITIVE_INFINITY
    const count = sum(docs, "count")
    const prometheus = project?.prometheus
    return {
        name: definition.name,
        label: definition.label,
        description: definition.description ?? null,
        side: definition.side,
        count,
        estimated: Math.round(sum(docs, "estimated")),
        ok: outcome("ok"),
        error: outcome("error"),
        cancelled: outcome("cancelled"),
        errors: [...errors].map(([type, total]) => ({ type, count: total })).sort((a, b) => b.count - a.count),
        averageMs: count > 0 ? Math.round(sum(docs, "totalMs") / count) : null,
        p95Ms: p95 === null ? null : (above ? TELEMETRY_BUCKETS.at(-1)! : p95) * 1000,
        p95Above: above,
        lastAt: iso(latest(docs)),
        prometheus: prometheus?.sdk ? (prometheus.operations.find(({ operation }) => operation === definition.name)?.count ?? 0) : null,
        umami: definition.event ? { event: definition.event, count: project?.umami ? (project.umami.events.find(({ name }) => name === definition.event)?.count ?? 0) : null } : null,
    }
}

function transportDto(docs: readonly ITelemetryRollup[]): TelemetryTransportDto {
    const sends = sum(docs, "sends")
    return { batches: sum(docs, "batches"), dropped: sum(docs, "dropped"), failed: sum(docs, "failed"), rejected: sum(docs, "rejected"), limited: sum(docs, "limited"), sends, averageSendMs: sends > 0 ? Math.round(sum(docs, "sendMs") / sends) : null }
}

async function releasesOf(environment: TelemetryEnvironment, docs: readonly ITelemetryRollup[]): Promise<TelemetryDiagnosticsDto["releases"]> {
    const counts = new Map<string | null, { version: string | null; count: number }>()
    for (const doc of docs) {
        const buildId = doc.buildId ?? null
        counts.set(buildId, { version: doc.version ?? null, count: (counts.get(buildId)?.count ?? 0) + (doc.count ?? 0) })
    }
    const ids = [...counts.keys()].flatMap((buildId) => (buildId ? [`${environment}|${buildId}`] : []))
    const known = new Map((await TelemetryRelease.find({ _id: { $in: ids } }).lean<ITelemetryRelease[]>()).map((release) => [release.buildId, release]))
    return [...counts]
        .map(([buildId, { version, count }]) => {
            const release = buildId ? known.get(buildId) : undefined
            return { version: release?.version ?? version, buildId, commit: release?.commit ?? null, startedAt: iso(release?.startedAt), count }
        })
        .sort((a, b) => (b.startedAt ?? "").localeCompare(a.startedAt ?? ""))
}

/** O que cada fonte recebeu de um ambiente nas últimas 24 horas. */
export async function getTelemetryDiagnostics(requested?: TelemetryEnvironment, now = new Date()): Promise<TelemetryDiagnosticsDto> {
    const currentEnvironment = telemetryEnvironment()
    const environment = requested ?? currentEnvironment
    await dbConnect()
    const [settings, docs, sources, project] = await Promise.all([
        savedTelemetrySettings(environment),
        TelemetryRollup.find({ environment, hour: { $gt: new Date(now.getTime() - DIAGNOSTICS_HOURS * HOUR_MS) } }).lean<ITelemetryRollup[]>(),
        TelemetrySource.find({ _id: { $in: [`${currentEnvironment}|prometheus`, `${currentEnvironment}|umami`] } }).lean<ITelemetrySource[]>(),
        TelemetryProject.findById("opex").lean<ITelemetryProject | null>(),
    ])
    const operations = docs.filter((doc) => doc.kind === "operation")
    const transport = transportDto(docs.filter((doc) => doc.kind === "transport"))
    const production = environment === "production"
    const shown = production ? (project ?? undefined) : undefined
    const external = (id: "prometheus" | "umami") => ({ production, enabled: settings.enabled, source: sources.find(({ _id }) => _id === `${currentEnvironment}|${id}`), project: shown })
    return {
        environment,
        currentEnvironment,
        settings,
        hours: DIAGNOSTICS_HOURS,
        sources: [
            appSource({ enabled: settings.enabled, count: sum(operations, "count"), lost: transport.failed + transport.rejected, lastAt: latest(operations) }),
            prometheusSource(external("prometheus")),
            umamiSource(external("umami")),
        ],
        operations: TELEMETRY_CATALOG.operations.map((definition) => operationDto(definition, operations.filter((doc) => doc.operation === definition.name), shown)),
        transport,
        releases: await releasesOf(environment, operations),
    }
}
