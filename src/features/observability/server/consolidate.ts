import { TelemetrySourceError, umamiAccessOf, umamiReader, type PrometheusReader, type PrometheusTarget } from "@nandobfer/integracoes/telemetria/integration/server"
import { TELEMETRY_CATALOG } from "@/features/telemetry/catalog"
import { TELEMETRY_PROJECTS } from "@/features/telemetry/constants"
import { dbConnect } from "@/lib/db"
import { ObservabilityHour, ObservabilityOperation, ObservabilityRelease, ObservabilityState, type IObservabilityRelease, type IObservabilitySignal, type IObservabilityState } from "@/lib/db/models/Observability"
import { TelemetryRollup } from "@/lib/db/models/Telemetry"
import { getIntegrationConfig } from "@/lib/integrations/runtime"
import { loggerFor } from "@/lib/logger"
import { publishAppEvent } from "@/lib/pusher/channels"
import { CLOSE_GRACE_MS, DAY_MS, HISTORY_RETENTION_DAYS, HOUR_MS, OBSERVABILITY_UPDATED_EVENT, PROMETHEUS_RETENTION_DAYS, type ObservabilityEnvironment, type ObservabilityPart } from "../constants"
import { releaseSpans } from "../logic/releases"
import { PROJECT_METRICS } from "../project-metrics"
import { hourSegments } from "./hour-segments"
import { collectSegments, observabilityReader, withPrometheusSlot, type CollectedSegment } from "./prometheus-source"
import { syncDiffs, syncReleases } from "./releases"

/**
 * Consolidação (rotina `observability-rollup`): copia para o MongoDB as horas fechadas antes que o Prometheus as apague.
 * Repetir a rotina, ou duas instâncias rodarem juntas, dá o mesmo resultado: cada hora é substituída inteira.
 */

const log = loggerFor({ feature: "observability" })
/** Horas por gravação: uma interrupção no preenchimento retroativo não perde o que já foi feito. */
const CHUNK_HOURS = 24
const RUN_BUDGET_MS = 4 * 60_000
/** Uma hora com deploy pode ter sido fechada antes de a versão ser registrada: as últimas são refeitas. */
const REDO_HOURS = 2

/** Sem `throwOnValidationError`, o Mongoose descarta calado o que não passa no schema, e a rotina seguiria como se tivesse gravado. */
const WRITE_OPTIONS = { ordered: false, throwOnValidationError: true } as const

const floorHour = (at: number) => Math.floor(at / HOUR_MS) * HOUR_MS
const ceilHour = (at: number) => Math.ceil(at / HOUR_MS) * HOUR_MS
const stateId = (project: string) => `${project}|production`

/** Horas que voltaram sem coleta e já têm dados gravados: o Prometheus foi recriado, e a leitura antiga é a que vale. */
async function keptHours(project: string, segments: readonly CollectedSegment[]): Promise<Set<number>> {
    const collected = new Set(segments.filter(({ coverage }) => coverage > 0).map(({ startAt }) => floorHour(startAt)))
    const empty = [...new Set(segments.map(({ startAt }) => floorHour(startAt)))].filter((hour) => !collected.has(hour))
    if (empty.length === 0) return new Set()
    const saved = await ObservabilityHour.find({ project, environment: "production", hour: { $in: empty.map((hour) => new Date(hour)) }, coverage: { $gt: 0 } }).select({ hour: 1 }).lean<{ hour: Date }[]>()
    return new Set(saved.map(({ hour }) => hour.getTime()))
}

async function saveHours(project: string, collected: readonly CollectedSegment[], now: Date): Promise<void> {
    const kept = await keptHours(project, collected)
    const segments = collected.filter(({ startAt }) => !kept.has(floorHour(startAt)))
    if (segments.length === 0) return
    const hours = [...new Set(segments.map(({ startAt }) => floorHour(startAt)))]
    // Uma hora, um documento: quem lê durante a gravação vê a divisão antiga inteira ou a nova inteira, nunca as duas.
    await ObservabilityHour.bulkWrite(
        hours.map((hour) => {
            const own = segments.filter(({ startAt }) => floorHour(startAt) === hour)
            const _id = `${project}|production|${new Date(hour).toISOString()}`
            return {
                replaceOne: {
                    filter: { _id },
                    replacement: {
                        // O Mongoose valida o documento sem olhar o filtro: sem o `_id` aqui, a hora seria recusada.
                        _id,
                        project,
                        environment: "production" as const,
                        hour: new Date(hour),
                        coverage: Math.max(...own.map(({ coverage }) => coverage)),
                        segments: own.map(({ startAt, endAt, ...segment }) => ({ ...segment, startAt: new Date(startAt), endAt: new Date(endAt) })),
                        computedAt: now,
                        expiresAt: new Date(hour + HISTORY_RETENTION_DAYS * DAY_MS),
                    },
                    upsert: true,
                },
            }
        }),
        WRITE_OPTIONS,
    )
}

interface SeenOperation {
    first: number
    last: number
    releaseId: string | null
}

/** A versão da primeira medição só é gravada na criação: o preenchimento segue a ordem do tempo. */
async function saveOperations(project: string, environment: ObservabilityEnvironment, seen: ReadonlyMap<string, SeenOperation>): Promise<void> {
    if (seen.size === 0) return
    await ObservabilityOperation.bulkWrite(
        [...seen].map(([operation, { first, last, releaseId }]) => ({
            updateOne: {
                filter: { _id: `${project}|${environment}|${operation}` },
                update: { $setOnInsert: { project, environment, operation, firstSeenAt: new Date(first), firstReleaseId: releaseId }, $max: { lastSeenAt: new Date(last), expiresAt: new Date(last + HISTORY_RETENTION_DAYS * DAY_MS) } },
                upsert: true,
            },
        })),
        WRITE_OPTIONS,
    )
}

/** Operações do SDK: a contagem já está no MongoDB, aqui entra só a primeira e a última medição. */
async function syncSdkOperations(): Promise<void> {
    const found = await TelemetryRollup.aggregate<{ _id: { environment: ObservabilityEnvironment; operation: string }; first: Date; last: Date; releaseId: string | null }>([
        { $match: { kind: "operation", operation: { $in: TELEMETRY_CATALOG.operations.map(({ name }) => name) } } },
        // Na hora de um deploy há duas versões: a que parou de medir antes é a mais antiga.
        { $sort: { hour: 1, lastAt: 1 } },
        { $group: { _id: { environment: "$environment", operation: "$operation" }, first: { $min: "$hour" }, last: { $max: "$lastAt" }, releaseId: { $first: "$buildId" } } },
    ])
    for (const environment of new Set(found.map(({ _id }) => _id.environment))) {
        const own = found.filter(({ _id }) => _id.environment === environment)
        await saveOperations("opex", environment, new Map(own.map(({ _id, first, last, releaseId }) => [_id.operation, { first: first.getTime(), last: last.getTime(), releaseId }])))
    }
}

/** Fecha as horas pendentes de um projeto. Devolve quantas foram gravadas. */
async function consolidateProject(reader: PrometheusReader, project: string, oldest: number | null, now: number, deadline: number): Promise<number> {
    const [state, releases] = await Promise.all([ObservabilityState.findById(stateId(project)).lean<IObservabilityState>(), ObservabilityRelease.find({ project, environment: "production" }).lean<IObservabilityRelease[]>()])
    const spans = releaseSpans(releases.map(({ releaseId, commit, starts }) => ({ id: releaseId, commit, starts })), now)
    const available = ceilHour(Math.max(oldest ?? 0, now - PROMETHEUS_RETENTION_DAYS * DAY_MS))
    const until = floorHour(now - CLOSE_GRACE_MS)
    const done = state?.consolidatedUntil?.getTime() ?? null
    if (done !== null && done < available) {
        await ObservabilityState.updateOne({ _id: stateId(project) }, { $push: { gaps: { $each: [{ from: new Date(done), to: new Date(available) }], $slice: -50 } }, $set: { consolidatedUntil: new Date(available) } })
    }
    let cursor = done === null ? available : Math.max(available, Math.min(done, until - REDO_HOURS * HOUR_MS))
    let saved = 0
    while (cursor < until && Date.now() < deadline) {
        const end = Math.min(until, cursor + CHUNK_HOURS * HOUR_MS)
        const segments = await collectSegments(reader, project, hourSegments(spans, cursor, end))
        await saveHours(project, segments, new Date(now))
        const seen = new Map<string, SeenOperation>()
        for (const { startAt, endAt, releaseId, rows } of segments) for (const { operation } of rows) seen.set(operation, { first: startAt, releaseId, ...seen.get(operation), last: endAt })
        await saveOperations(project, "production", seen)
        // Só depois das gravações: daqui em diante a leitura não busca mais estas horas no Prometheus. `$max`: outra instância pode ter ido mais longe.
        await ObservabilityState.updateOne({ _id: stateId(project) }, { $max: { consolidatedUntil: new Date(end) } }, { upsert: true })
        saved += Math.round((end - cursor) / HOUR_MS)
        cursor = end
    }
    return saved
}

const signal = (state: IObservabilitySignal["state"], message: string, now: Date): IObservabilitySignal => ({ state, message, checkedAt: now })

const prometheusSignal = (target: PrometheusTarget | undefined, now: Date) => {
    if (!target) return signal("missing", "O projeto não está entre os alvos do Prometheus.", now)
    return target.up ? signal("ok", "O alvo responde à coleta.", now) : signal("unavailable", "O Prometheus não alcança o alvo do projeto.", now)
}

async function checkUmami(now: Date): Promise<void> {
    const save = (project: string, umami: IObservabilityState["umami"]) => ObservabilityState.updateOne({ _id: stateId(project) }, { $set: { project, environment: "production", umami } }, { upsert: true })
    try {
        const websites = await umamiReader(umamiAccessOf(await getIntegrationConfig("telemetria"))).websites()
        await Promise.all(
            TELEMETRY_PROJECTS.map(({ id, domain }) => {
                const website = websites.find((item) => item.domain === domain)
                return save(id, website ? { ...signal("ok", "Site encontrado no Umami.", now), websiteId: website.id } : { ...signal("missing", `Nenhum site com o domínio ${domain} no Umami. Cadastre-o ou corrija o domínio.`, now), websiteId: null })
            }),
        )
    } catch (error) {
        if (!(error instanceof TelemetrySourceError)) throw error
        // O id do site continua valendo: a falha pode ser passageira.
        await Promise.all(TELEMETRY_PROJECTS.map(({ id }) => ObservabilityState.updateOne({ _id: stateId(id) }, { $set: { project: id, environment: "production", "umami.state": "unavailable", "umami.message": error.message, "umami.checkedAt": now } }, { upsert: true }).catch(() => save(id, { ...signal("unavailable", error.message, now), websiteId: null }))))
    }
}

export async function runObservabilityRollup(now = new Date()): Promise<string> {
    await dbConnect()
    const deadline = Date.now() + RUN_BUDGET_MS
    const published = new Map<string, Set<ObservabilityPart>>()
    const mark = (project: string, part: ObservabilityPart) => published.set(project, (published.get(project) ?? new Set()).add(part))

    for (const project of await syncReleases(now)) mark(project, "releases")
    await syncSdkOperations()
    await checkUmami(now)

    let hours = 0
    const failures: string[] = []
    try {
        const reader = await observabilityReader()
        const targets = (await withPrometheusSlot(() => reader.targets())).filter(({ environment }) => environment === "production")
        const oldest = await withPrometheusSlot(() => reader.oldestSampleAt())
        const mapped = new Set(TELEMETRY_PROJECTS.map(({ id }) => id))
        const projects = [...new Set([...mapped, ...targets.map(({ project }) => project)])]
        for (const project of projects) {
            const own = targets.filter((target) => target.project === project)
            const base = { project, environment: "production", mapped: mapped.has(project), prometheus: prometheusSignal(own.find(({ up }) => up) ?? own[0], now), lastRunAt: now }
            await ObservabilityState.updateOne({ _id: stateId(project) }, { $set: base }, { upsert: true })
            if (!PROJECT_METRICS[project]) continue
            let lastError: string | null = null
            try {
                const saved = await consolidateProject(reader, project, oldest, now.getTime(), deadline)
                hours += saved
                if (saved > 0) mark(project, "hours")
            } catch (error) {
                if (!(error instanceof TelemetrySourceError)) throw error
                lastError = error.message
                failures.push(project)
            }
            await ObservabilityState.updateOne({ _id: stateId(project) }, { $set: { lastError } })
        }
        // Um alvo sem mapa que saiu do Prometheus deixa de aparecer.
        await ObservabilityState.deleteMany({ mapped: false, project: { $nin: projects } })
    } catch (error) {
        if (!(error instanceof TelemetrySourceError)) throw error
        failures.push("Prometheus")
        await Promise.all(TELEMETRY_PROJECTS.map(({ id }) => ObservabilityState.updateOne({ _id: stateId(id) }, { $set: { project: id, environment: "production", mapped: true, lastRunAt: now, lastError: error.message, prometheus: signal("unavailable", error.message, now) } }, { upsert: true })))
    }

    for (const project of await syncDiffs(now)) mark(project, "releases")
    for (const [project, parts] of published) for (const part of parts) await publishAppEvent(OBSERVABILITY_UPDATED_EVENT, { project, part })
    if (failures.length > 0) log.warn({ failures }, "[observability] consolidação incompleta")
    return `${hours} hora(s) consolidada(s)${failures.length ? `; falha em ${failures.join(", ")}` : ""}`
}
