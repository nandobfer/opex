import { randomUUID } from "node:crypto"
import type { EpicExecutionMode } from "@/lib/db/models/Epic"
import { EpicHoldLedger, EpicHoldObservation, type IEpicHold, type IEpicHoldCount, type IEpicHoldLedger, type IEpicHoldObservation } from "@/lib/db/models/EpicExecution"
import { logger } from "@/lib/logger"
import type { ObservedHold } from "../../execution/constants"
import { createRotation, within } from "./budget"
import { applyHoldCounts, executionMetricKey, metricOrigin } from "./telemetry"

/**
 * Esperas dos épicos (OPE-274). Cada observação é um registro próprio, com horário e id: gravar nunca depende do que outro processo
 * gravou, e a ordem de chegada não importa. As mudanças são calculadas depois, na ordem dos horários, e somadas nos contadores. Nada
 * disto toca no épico nem na trava dos vínculos.
 */

/** Contagens guardadas antes de as novas se juntarem às de outra hora. */
export const HOLD_COUNTS_MAX = 200
/** Contagens enviadas ao mesmo tempo: com os contadores fora do ar, as outras continuam abertas e se juntam. */
const SEALED_MAX = HOLD_COUNTS_MAX / 2
/** Prazo da soma em cada passada da rotina; o que faltar fica para a próxima. */
export const DRAIN_BUDGET_MS = 5_000
/** Tempo que uma observação espera pelas de outros processos, que podem demorar a gravar, antes de entrar na conta. */
export const HOLD_SETTLE_MS = 15 * 60_000
const OBSERVATIONS_PER_DRAIN = 500
/** Observações em memória enquanto o banco as recusa. */
const UNSAVED_MAX = 1_000

type Holds = Record<string, IEpicHold>
export type HoldReasons = Record<string, ObservedHold>
export type HoldChange = Pick<IEpicHoldCount, "metric" | "count" | "durationMs">

/** Observações que o banco ainda não confirmou, por id: repetir a gravação não duplica. */
const unsaved = new Map<string, IEpicHoldObservation>()
/** Desempata as do mesmo instante. */
let seq = 0

const sameReasons = (a: Record<string, string>, b: Record<string, string>) => {
    const ids = Object.keys(a)
    return ids.length === Object.keys(b).length && ids.every((id) => a[id] === b[id])
}

/** Anota o que segura cada entrega em `at` (o instante em que a leitura começou). `mode: null` = épico excluído. Grave com `flushHolds`. */
export function noteHolds(epicId: string, at: Date, mode: EpicExecutionMode | null, reasons: HoldReasons): void {
    const [first, second] = [...unsaved.values()].filter((item) => item.epicId === epicId).slice(-2)
    // Sem banco, a repetição do meio não acrescenta nada: ficam a primeira e a última confirmação.
    if (first && second && second.at <= at && sameReasons(first.reasons, second.reasons) && sameReasons(second.reasons, reasons)) unsaved.delete(second._id)
    const _id = randomUUID()
    unsaved.set(_id, { _id, epicId, at, seq: ++seq, origin: mode && { mode, ...metricOrigin() }, reasons, waiting: Object.keys(reasons).length })
    if (unsaved.size <= UNSAVED_MAX) return
    unsaved.delete(unsaved.keys().next().value!)
    logger.warn("[epicos] Observação de espera descartada: o banco recusa as gravações há muito tempo")
}

/** Grava as observações pendentes de uma vez, de todos os épicos. Lança se o banco recusar: elas continuam na memória. */
export async function flushHolds(): Promise<void> {
    const batch = [...unsaved.values()]
    if (!batch.length) return
    await EpicHoldObservation.bulkWrite(
        batch.map(({ _id, ...fields }) => ({ updateOne: { filter: { _id }, update: { $setOnInsert: fields }, upsert: true } })),
        { ordered: false },
    )
    for (const { _id } of batch) unsaved.delete(_id)
}

const waitingNow = () => [...unsaved.values()].filter((item) => item.waiting > 0).map((item) => item.epicId)

/** Épicos com esperas que ainda podem precisar terminar. */
export async function epicsWithHolds(): Promise<string[]> {
    const [observed, counted] = await Promise.all([EpicHoldObservation.distinct("epicId", { waiting: { $gt: 0 } }), EpicHoldLedger.distinct("_id", { waiting: { $gt: 0 } })])
    return [...waitingNow(), ...(observed as string[]), ...(counted as string[])]
}

export async function hasHolds(epicId: string): Promise<boolean> {
    return waitingNow().includes(epicId) || Boolean(await EpicHoldObservation.exists({ epicId, waiting: { $gt: 0 } })) || Boolean(await EpicHoldLedger.exists({ _id: epicId, waiting: { $gt: 0 } }))
}

const withoutHour = ({ metric }: HoldChange) => [metric.environment, metric.version, metric.mode, metric.event, metric.reason].join("|")

/** Junta as mudanças iguais. A contagem já enviada (`sealed`) não muda mais: o recibo dela vale para o valor que tinha. */
export function addHoldCounts(counts: readonly IEpicHoldCount[], changes: readonly HoldChange[]): IEpicHoldCount[] {
    const result = counts.map((item) => ({ ...item }))
    for (const { metric, count, durationMs } of changes) {
        const same = result.find((item) => !item.sealed && item.metric._id === metric._id)
        // Registro cheio (contadores fora do ar por muitas horas): quantidade e duração se mantêm, só a hora fica aproximada.
        const target = same ?? (result.length >= HOLD_COUNTS_MAX ? result.find((item) => !item.sealed && withoutHour(item) === withoutHour({ metric, count, durationMs })) : undefined)
        if (target) Object.assign(target, { count: target.count + count, durationMs: target.durationMs + durationMs })
        else result.push({ id: randomUUID(), metric, count, durationMs, sealed: false })
    }
    return result
}

type Folded = Pick<IEpicHoldLedger, "at" | "holds">

/** Mudanças entre observações na ordem dos horários. Repetir o mesmo motivo, no mesmo processo ou em outro, não é mudança. */
function foldObservations(from: Folded, observations: readonly IEpicHoldObservation[]): Folded & { changes: HoldChange[] } {
    let { at, holds } = from
    const changes: HoldChange[] = []
    for (const observation of observations) {
        const { origin, reasons } = observation
        const count = (event: "held" | "unheld" | "missed", reason: string | null, durationMs: number) => {
            if (origin) changes.push({ metric: executionMetricKey({ mode: origin.mode, event, reason: reason as ObservedHold | null }, observation.at, origin), count: 1, durationMs })
        }
        // Chegou depois de o período dela já ter sido contado: fica registrado que faltou.
        if (at && observation.at < at) {
            count("missed", null, 0)
            logger.warn({ epicId: observation.epicId }, "[epicos] Observação de espera gravada tarde demais para entrar na conta")
            continue
        }
        const before: Holds = holds
        const after: Holds = {}
        for (const [id, reason] of Object.entries(reasons ?? {})) after[id] = before[id]?.reason === reason ? before[id]! : { reason, since: observation.at }
        for (const [id, hold] of Object.entries(after)) if (before[id] !== hold) count("held", hold.reason, 0)
        for (const [id, hold] of Object.entries(before)) if (after[id] !== hold) count("unheld", hold.reason, observation.at.getTime() - new Date(hold.since).getTime())
        holds = after
        at = observation.at
    }
    return { at, holds, changes }
}

async function createLedger(ledger: IEpicHoldLedger): Promise<boolean> {
    try {
        await EpicHoldLedger.create(ledger)
        return true
    } catch (error) {
        // Outro processo criou o registro agora.
        if ((error as { code?: number }).code === 11000) return false
        throw error
    }
}

const idsOf = (observations: readonly IEpicHoldObservation[]) => observations.map((item) => item._id)

/** Leva as observações do épico para o registro dele e soma o que falta nos contadores. */
async function drainLedger(epicId: string, horizon: Date, until: number): Promise<void> {
    // O registro antes das observações: se outro processo as contar no meio, a gravação abaixo não entra.
    const ledger = await EpicHoldLedger.findById(epicId).lean()
    const due = (await EpicHoldObservation.find({ epicId, at: { $lte: horizon } }).sort({ at: 1, seq: 1, _id: 1 }).limit(OBSERVATIONS_PER_DRAIN).lean()) as IEpicHoldObservation[]
    const already = new Set(ledger?.folded)
    const fresh = due.filter((item) => !already.has(item._id))
    // Contadas antes de uma queda e ainda não apagadas.
    if (fresh.length < due.length) await EpicHoldObservation.deleteMany({ _id: { $in: idsOf(due.filter((item) => already.has(item._id))) } })

    const { at, holds, changes } = foldObservations({ at: ledger?.at ?? null, holds: ledger?.holds ?? {} }, fresh)
    const pending = addHoldCounts(ledger?.counts ?? [], changes)
    const sent = new Set(pending.filter((item) => item.sealed).map((item) => item.metric._id))
    // Uma contagem enviada por contador: enquanto ela não entra, as novas se juntam na seguinte.
    let room = SEALED_MAX - pending.filter((item) => item.sealed).length
    const counts = pending.map((item) => (item.sealed || sent.has(item.metric._id) || room-- <= 0 ? item : { ...item, sealed: true }))
    const fields = { rev: randomUUID(), at, holds, waiting: Object.keys(holds).length, counts, folded: fresh.length ? idsOf(fresh) : [...already] }
    const claimed = ledger ? (await EpicHoldLedger.updateOne({ _id: epicId, rev: ledger.rev }, { $set: fields })).matchedCount > 0 : await createLedger({ _id: epicId, ...fields })
    if (!claimed) return
    if (fresh.length) await EpicHoldObservation.deleteMany({ _id: { $in: idsOf(fresh) } })
    const done = await applyHoldCounts(counts.filter((item) => item.sealed), until)
    if (done.length) await EpicHoldLedger.updateOne({ _id: epicId }, { $pull: { counts: { id: { $in: done } } }, $set: { rev: randomUUID() } })
}

const rotation = createRotation()

/** Conta as esperas observadas, dentro do prazo. Roda depois das filas: medir não atrasa nenhuma mesa. Nunca lança. */
export function drainHoldCounts(): Promise<void> {
    const failed = (error: unknown) => logger.warn({ err: error }, "[epicos] Esperas não contadas; a próxima passada tenta de novo")
    return within(DRAIN_BUDGET_MS, async (until) => {
        try {
            const horizon = new Date(Date.now() - HOLD_SETTLE_MS)
            const [observed, counted] = await Promise.all([EpicHoldObservation.distinct("epicId", { at: { $lte: horizon } }), EpicHoldLedger.distinct("_id", { "counts.0": { $exists: true } })])
            for (const epicId of rotation.order(new Set([...observed, ...counted] as string[]), (id) => id)) {
                if (Date.now() >= until) return
                rotation.mark(epicId)
                await drainLedger(epicId, horizon, until).catch(failed)
            }
        } catch (error) {
            failed(error)
        }
    })
}
