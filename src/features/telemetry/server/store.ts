import type { AnyBulkWriteOperation } from "mongoose"
import type { TelemetryEnvironment, TelemetryReleaseRef } from "@nandobfer/integracoes/telemetria"
import type { TelemetryDrain, TelemetryRollup as Rollup, TelemetryTransport } from "@nandobfer/integracoes/telemetria/server"
import { dbConnect } from "@/lib/db"
import { TelemetryCatalog, TelemetryFlush, TelemetryRelease, TelemetryRollup, type ITelemetryRelease, type ITelemetryRollup } from "@/lib/db/models/Telemetry"
import { publishAppEvent } from "@/lib/pusher/channels"
import { telemetryEnvironment } from "@/lib/telemetry/production"
import { currentRelease } from "@/lib/telemetry/release"
import { telemetry } from "@/lib/telemetry/server"
import { TELEMETRY_CATALOG } from "../catalog"
import { TELEMETRY_UPDATED_EVENT } from "../constants"
import { releaseRanges } from "./release-ranges"

const DAY_MS = 86_400_000
const MAX_STARTS = 200

const expiresAt = (environment: TelemetryEnvironment, from: number) => new Date(from + (environment === "production" ? 400 : 30) * DAY_MS)

function operationWrite(environment: TelemetryEnvironment, now: Date, rollup: Rollup): AnyBulkWriteOperation<ITelemetryRollup> {
    const { version, buildId } = rollup.release
    const hour = new Date(rollup.hour)
    const { operation, side, outcome, errorType } = rollup
    const buckets = Object.fromEntries(rollup.buckets.flatMap((count, index) => (count > 0 ? [[`buckets.${index}`, count]] : [])))
    return {
        updateOne: {
            filter: { _id: [environment, hour.toISOString(), buildId ?? version ?? "-", operation, outcome, errorType ?? "-"].join("|") },
            update: {
                $setOnInsert: { kind: "operation", environment, hour, version, buildId, operation, side, outcome, errorType, expiresAt: expiresAt(environment, rollup.hour) },
                $inc: { count: rollup.count, estimated: rollup.estimated, totalMs: Math.round(rollup.totalMs), ...buckets },
                $max: { lastAt: now },
            },
            upsert: true,
        },
    }
}

function transportWrite(environment: TelemetryEnvironment, now: Date, { hour: start, rejectedBy, ...counters }: TelemetryTransport): AnyBulkWriteOperation<ITelemetryRollup> {
    const hour = new Date(start)
    const reasons = Object.fromEntries(Object.entries(rejectedBy).map(([reason, count]) => [`rejectedBy.${reason}`, count]))
    return {
        updateOne: {
            filter: { _id: [environment, hour.toISOString(), "transport"].join("|") },
            update: { $setOnInsert: { kind: "transport", environment, hour, expiresAt: expiresAt(environment, start) }, $inc: { ...counters, ...reasons }, $max: { lastAt: now } },
            upsert: true,
        },
    }
}

/** Itens não gravados. Numa falha parcial, repetir o lote inteiro contaria duas vezes o que já entrou. */
function unsavedPart(drain: TelemetryDrain, error: unknown): TelemetryDrain {
    const writeErrors = (error as { writeErrors?: { index: number }[] } | null)?.writeErrors
    if (!Array.isArray(writeErrors) || writeErrors.length === 0) return drain
    const failed = new Set(writeErrors.map(({ index }) => index))
    return {
        rollups: drain.rollups.filter((_, index) => failed.has(index)),
        transport: drain.transport.filter((_, index) => failed.has(drain.rollups.length + index)),
    }
}

/**
 * Grava os contadores acumulados na memória. Na falha, eles voltam para a próxima gravação e `savedUntil` não avança. Sem nada
 * a gravar, ele avança: não houve medição desde a gravação anterior.
 */
export async function flushTelemetry(now = new Date()): Promise<void> {
    const drain = telemetry.drain()
    const pending = drain.rollups.length + drain.transport.length > 0
    const environment = telemetryEnvironment()
    try {
        await dbConnect()
        if (pending) await TelemetryRollup.bulkWrite([...drain.rollups.map((item) => operationWrite(environment, now, item)), ...drain.transport.map((item) => transportWrite(environment, now, item))], { ordered: false })
    } catch (error) {
        telemetry.restore(unsavedPart(drain, error))
        throw error
    }
    // Fora do `try`: os contadores já entraram, e devolvê-los contaria duas vezes.
    await TelemetryFlush.updateOne({ _id: environment }, { $max: { savedUntil: now } }, { upsert: true })
    if (pending) await publishAppEvent(TELEMETRY_UPDATED_EVENT, { environment })
}

/** Registra a versão em execução, desde `now` (início do processo), e as operações que ela sabe medir. */
export async function registerTelemetryRelease(now = new Date()): Promise<void> {
    await dbConnect()
    const environment = telemetryEnvironment()
    const { version, buildId, commit } = currentRelease()
    if (buildId) {
        await TelemetryRelease.updateOne(
            { _id: `${environment}|${buildId}` },
            { $setOnInsert: { environment, version, buildId, commit, startedAt: now }, $set: { lastStartedAt: now, expiresAt: expiresAt(environment, now.getTime()) }, $push: { starts: { $each: [now], $slice: -MAX_STARTS } } },
            { upsert: true },
        )
    }
    await TelemetryCatalog.bulkWrite(
        TELEMETRY_CATALOG.operations.map(({ name, feature, side, label, event }) => ({
            updateOne: {
                filter: { _id: `${environment}|${name}` },
                update: { $set: { environment, operation: name, feature, side, label, event: event ?? null, buildId, updatedAt: now } },
                upsert: true,
            },
        })),
        { ordered: false },
    )
}

const known = new Set<string>()

/** O navegador só pode atribuir sinais a uma versão que já rodou neste ambiente (a aba pode ser anterior ao deploy). */
export async function isKnownRelease({ version, buildId }: TelemetryReleaseRef): Promise<boolean> {
    if (!buildId) return false
    const current = currentRelease()
    if (buildId === current.buildId) return version === current.version
    const key = `${telemetryEnvironment()}|${buildId}`
    if (known.has(`${key}|${version}`)) return true
    try {
        await dbConnect()
        if (!(await TelemetryRelease.exists({ _id: key, version }))) return false
    } catch {
        // Sem banco, a medição entra sem versão em vez de se perder.
        return false
    }
    known.add(`${key}|${version}`)
    return true
}

let history: { key: string; builds: string[] } | null = null

/**
 * Quantas versões a aba está atrás deste processo (0 = a mesma); `null` = não identificada. Vira label no Prometheus, que não
 * recebe build nem commit. O que rodou antes deste processo não muda: uma leitura basta.
 */
export async function releaseAge({ buildId }: TelemetryReleaseRef): Promise<number | null> {
    const current = currentRelease().buildId
    if (!buildId || !current) return null
    if (buildId === current) return 0
    const environment = telemetryEnvironment()
    const key = `${environment}|${current}`
    if (history?.key !== key) {
        try {
            await dbConnect()
            const releases = await TelemetryRelease.find({ environment }).select({ buildId: 1, startedAt: 1, starts: 1 }).lean<ITelemetryRelease[]>()
            const own = releaseRanges(releases, 0, Date.now()).filter((range) => range.buildId === current).at(-1)
            if (!own) return null
            history = { key, builds: own.builds }
        } catch {
            return null
        }
    }
    const age = history.builds.indexOf(buildId)
    return age === -1 ? null : age
}
