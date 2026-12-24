import type { TelemetryEnvironment } from "@nandobfer/integracoes/telemetria"
import { TelemetryFlush, TelemetryLoss, TelemetryRollup, type ITelemetryFlush, type ITelemetryLoss, type ITelemetryRollup } from "@/lib/db/models/Telemetry"

const DAY_MS = 86_400_000
const TIMEOUT_MS = 10_000

export const expiresAt = (environment: TelemetryEnvironment, from: number) => new Date(from + (environment === "production" ? 400 : 30) * DAY_MS)

/**
 * Até onde os contadores de um ambiente estão gravados com certeza; 0 = nunca. Tempo decorrido não confirma nada: numa falha,
 * eles ficam na memória do processo. Sem o registro (versão anterior a ele), vale a última gravação conhecida.
 */
export async function savedUntil(environment: TelemetryEnvironment): Promise<number> {
    const flush = await TelemetryFlush.findById(environment).maxTimeMS(TIMEOUT_MS).lean<ITelemetryFlush>()
    if (flush) return flush.savedUntil.getTime()
    const last = async (filter: object, field: "hour" | "lastAt") => (await TelemetryRollup.find({ environment, kind: "operation", ...filter }).sort({ [field]: -1 }).limit(1).maxTimeMS(TIMEOUT_MS).lean<ITelemetryRollup[]>())[0]
    const hour = (await last({}, "hour"))?.hour
    return hour ? ((await last({ hour }, "lastAt"))?.lastAt.getTime() ?? 0) : 0
}

/** Trechos em que contadores podem ter se perdido com o fim de um processo, do mais antigo ao mais novo, só na parte dentro do período. */
export async function lossesIn(environment: TelemetryEnvironment, from: number, to: number): Promise<{ from: number; to: number }[]> {
    const losses = await TelemetryLoss.find({ environment, from: { $lt: new Date(to) }, to: { $gt: new Date(from) } })
        .sort({ from: 1 })
        .maxTimeMS(TIMEOUT_MS)
        .lean<ITelemetryLoss[]>()
    return losses.map((loss) => ({ from: Math.max(from, loss.from.getTime()), to: Math.min(to, loss.to.getTime()) }))
}

let previous: number | null = null
let continuous = false

/** Só para os testes: o que um processo novo sabe do anterior. */
export function forgetFlushes(): void {
    previous = null
    continuous = false
}

/** Corte deixado pelo processo anterior. Precisa ser lido antes da primeira gravação deste, que o mudaria. */
export async function readPreviousFlush(environment: TelemetryEnvironment): Promise<void> {
    previous ??= await savedUntil(environment)
}

/**
 * Confirma que tudo o que este processo mediu até `now` está gravado. Ele nada sabe do anterior: a memória vazia no início pode
 * ser falta de uso ou contadores perdidos. Por isso o trecho entre o último corte e o início dele fica registrado como perda,
 * antes de o corte avançar.
 */
export async function confirmFlush(environment: TelemetryEnvironment, now: Date, startedAt: Date): Promise<void> {
    if (!continuous && previous && previous < startedAt.getTime()) {
        const from = new Date(previous)
        await TelemetryLoss.updateOne({ _id: `${environment}|${from.toISOString()}` }, { $setOnInsert: { environment, from, expiresAt: expiresAt(environment, startedAt.getTime()) }, $max: { to: startedAt } }, { upsert: true })
    }
    await TelemetryFlush.updateOne({ _id: environment }, { $max: { savedUntil: now } }, { upsert: true })
    continuous = true
}
