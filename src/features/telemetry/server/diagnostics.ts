import { bucketQuantile, TELEMETRY_BUCKETS, TELEMETRY_REJECTIONS, type TelemetryEnvironment, type TelemetryErrorType } from "@nandobfer/integracoes/telemetria"
import { dbConnect } from "@/lib/db"
import { TelemetryProject, TelemetryRelease, TelemetryRollup, TelemetrySource, type ITelemetryProject, type ITelemetryRelease, type ITelemetryRollup, type ITelemetrySource, type PrometheusOperationCount, type UmamiEventCount } from "@/lib/db/models/Telemetry"
import { telemetryEnvironment } from "@/lib/telemetry/production"
import { TELEMETRY_CATALOG } from "../catalog"
import { DIAGNOSTICS_HOURS } from "../constants"
import type { TelemetryDiagnosticsDto, TelemetryOperationDto, TelemetryReleaseOperationsDto, TelemetryTransportDto } from "../types"
import { savedTelemetrySettings } from "./settings"
import { browserSource, iso, prometheusSource, serverSource, umamiSource } from "./sources"

const HOUR_MS = 3_600_000

const sum = (docs: readonly ITelemetryRollup[], key: "count" | "estimated" | "totalMs" | "batches" | "dropped" | "failed" | "refused" | "rejected" | "limited" | "sends" | "sendMs") => docs.reduce((total, doc) => total + (doc[key] ?? 0), 0)

const latest = (docs: readonly ITelemetryRollup[]) => docs.reduce<Date | null>((last, { lastAt }) => (last && last >= lastAt ? last : lastAt), null)

interface ExternalCounts {
    /** `null` = sem leitura do Prometheus. Operação fora da lista = sem amostras suficientes, o que não é zero. */
    prometheus: readonly PrometheusOperationCount[] | null
    /** `null` = sem leitura do Umami. */
    umami: readonly UmamiEventCount[] | null
}

function operationDto(definition: (typeof TELEMETRY_CATALOG)["operations"][number], docs: readonly ITelemetryRollup[], { prometheus, umami }: ExternalCounts): TelemetryOperationDto {
    const outcome = (value: string) => sum(docs.filter((doc) => doc.outcome === value), "count")
    const errors = new Map<TelemetryErrorType, number>()
    for (const doc of docs) if (doc.outcome === "error") errors.set(doc.errorType ?? "unknown", (errors.get(doc.errorType ?? "unknown") ?? 0) + (doc.count ?? 0))
    const buckets = [...TELEMETRY_BUCKETS, null].map((_, index) => docs.reduce((total, doc) => total + (doc.buckets?.[index] ?? 0), 0))
    const p95 = bucketQuantile(buckets, 0.95)
    const above = p95 === Number.POSITIVE_INFINITY
    const count = sum(docs, "count")
    const external = prometheus?.find(({ operation }) => operation === definition.name)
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
        prometheus: external ? { count: external.count, errors: external.errors } : null,
        umami: definition.event ? { event: definition.event, count: umami ? (umami.find(({ name }) => name === definition.event)?.count ?? 0) : null } : null,
    }
}

function transportDto(docs: readonly ITelemetryRollup[]): TelemetryTransportDto {
    const sends = sum(docs, "sends")
    const rejectedBy = TELEMETRY_REJECTIONS.map((reason) => ({ reason, count: docs.reduce((total, doc) => total + (doc.rejectedBy?.[reason] ?? 0), 0) })).filter(({ count }) => count > 0)
    return {
        batches: sum(docs, "batches"),
        dropped: sum(docs, "dropped"),
        failed: sum(docs, "failed"),
        refused: sum(docs, "refused"),
        rejected: sum(docs, "rejected"),
        rejectedBy,
        limited: sum(docs, "limited"),
        sends,
        averageSendMs: sends > 0 ? Math.round(sum(docs, "sendMs") / sends) : null,
    }
}

/**
 * As mesmas operações, separadas pela versão que as mediu: a carregada na aba, para as do navegador, e a do processo, para as
 * do servidor. Uma fonte externa que não comprova a versão fica `null`, nunca zero.
 */
async function releasesOf(environment: TelemetryEnvironment, docs: readonly ITelemetryRollup[], project: ITelemetryProject | undefined): Promise<TelemetryReleaseOperationsDto[]> {
    const prometheus = project?.prometheus?.releases ?? []
    const umami = project?.umami?.releases ?? []
    const builds = [...new Set([...docs, ...prometheus, ...umami].map(({ buildId }) => buildId ?? null))]
    const ids = builds.flatMap((buildId) => (buildId ? [`${environment}|${buildId}`] : []))
    const known = await TelemetryRelease.find({ _id: { $in: ids } }).lean<ITelemetryRelease[]>()
    return builds
        .map((buildId): TelemetryReleaseOperationsDto => {
            const own = docs.filter((doc) => (doc.buildId ?? null) === buildId)
            const release = known.find((item) => item.buildId === buildId)
            const external = {
                prometheus: prometheus.find((item) => item.buildId === buildId)?.operations ?? null,
                umami: umami.find((item) => item.buildId === buildId)?.events ?? null,
            }
            const operations = TELEMETRY_CATALOG.operations.map((definition) => operationDto(definition, own.filter((doc) => doc.operation === definition.name), external))
            return {
                version: release?.version ?? own[0]?.version ?? null,
                buildId,
                commit: release?.commit ?? null,
                startedAt: iso(release?.startedAt),
                count: sum(own, "count"),
                operations: operations.filter((operation) => operation.count > 0 || (operation.prometheus?.count ?? 0) > 0 || (operation.umami?.count ?? 0) > 0),
            }
        })
        .filter(({ operations }) => operations.length > 0)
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
    const received = (side: "browser" | "server") => {
        const own = operations.filter((doc) => doc.side === side)
        return { enabled: settings.enabled, count: sum(own, "count"), lastAt: latest(own) }
    }
    const external = (id: "prometheus" | "umami") => ({ production, enabled: settings.enabled, source: sources.find(({ _id }) => _id === `${currentEnvironment}|${id}`), project: shown })
    return {
        environment,
        currentEnvironment,
        settings,
        hours: DIAGNOSTICS_HOURS,
        sources: [
            browserSource({ ...received("browser"), transport }),
            serverSource(received("server")),
            prometheusSource(external("prometheus")),
            umamiSource(external("umami")),
        ],
        operations: TELEMETRY_CATALOG.operations.map((definition) => operationDto(definition, operations.filter((doc) => doc.operation === definition.name), { prometheus: shown?.prometheus?.sdk ? shown.prometheus.operations : null, umami: shown?.umami?.events ?? null })),
        transport,
        releases: await releasesOf(environment, operations, shown),
    }
}
