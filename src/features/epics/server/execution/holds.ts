import { randomUUID } from "node:crypto"
import type { EpicExecutionMode } from "@/lib/db/models/Epic"
import { EpicHoldLedger, EpicHoldObservation, type IEpicHold, type IEpicHoldCount, type IEpicHoldLedger, type IEpicHoldObservation } from "@/lib/db/models/EpicExecution"
import { logger } from "@/lib/logger"
import type { ObservedHold } from "../../execution/constants"
import { createRotation, within } from "./budget"
import { applyHoldCounts, executionMetricKey, metricOrigin } from "./telemetry"

/**
 * Esperas dos épicos (OPE-274). Cada observação é um registro próprio, com horário e id: gravar nunca depende do que outro processo
 * gravou, e a ordem de chegada não importa. As mudanças são calculadas depois, na ordem dos horários, e somadas nos contadores; a
 * observação que chega depois da conta a refaz, e só a diferença é somada. Nada disto toca no épico nem na trava dos vínculos.
 */

/** Contagens guardadas antes de as definitivas se juntarem às de outra hora. */
export const HOLD_COUNTS_MAX = 200
/** Contagens enviadas ao mesmo tempo: com os contadores fora do ar, as outras continuam abertas e se juntam. */
const SEALED_MAX = HOLD_COUNTS_MAX / 2
/** Prazo da soma em cada passada da rotina; o que faltar fica para a próxima. */
export const DRAIN_BUDGET_MS = 5_000
/** Tempo que uma observação espera pelas de outros processos, que podem demorar a gravar, antes de entrar na conta. */
export const HOLD_SETTLE_MS = 15 * 60_000
/** Tempo que uma observação contada fica guardada para a conta poder ser refeita. */
export const HOLD_KEEP_MS = 7 * 24 * 60 * 60_000
const OBSERVATIONS_PER_DRAIN = 500
/** Observações em memória enquanto o banco as recusa. */
const UNSAVED_MAX = 10_000
const HOUR_MS = 60 * 60_000

type Holds = Record<string, IEpicHold>
export type HoldReasons = Record<string, ObservedHold>
export type HoldChange = Pick<IEpicHoldCount, "metric" | "count" | "durationMs">

/** Observações que o banco ainda não confirmou, por id: repetir a gravação não duplica. */
const unsaved = new Map<string, IEpicHoldObservation>()
/** Desempata as do mesmo instante. */
let seq = 0

/**
 * Anota o que segura cada entrega em `at` (o instante em que a leitura começou). `mode: null` = épico excluído. Grave com `flushHolds`.
 * A repetição também é guardada: outro processo pode ter visto outro motivo entre duas iguais, e só a conta enxerga todas.
 */
export function noteHolds(epicId: string, at: Date, mode: EpicExecutionMode | null, reasons: HoldReasons): void {
    const _id = randomUUID()
    unsaved.set(_id, { _id, epicId, at, seq: ++seq, origin: mode && { mode, ...metricOrigin() }, reasons, waiting: Object.keys(reasons).length, counted: false })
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

/** Inclui as gravadas antes de a marca existir. */
const UNCOUNTED = { counted: { $ne: true } }

const waitingNow = () => [...unsaved.values()].filter((item) => item.waiting > 0).map((item) => item.epicId)

/** Épicos com esperas que ainda podem precisar terminar. */
export async function epicsWithHolds(): Promise<string[]> {
    const [observed, counted] = await Promise.all([EpicHoldObservation.distinct("epicId", { ...UNCOUNTED, waiting: { $gt: 0 } }), EpicHoldLedger.distinct("_id", { waiting: { $gt: 0 } })])
    return [...waitingNow(), ...(observed as string[]), ...(counted as string[])]
}

export async function hasHolds(epicId: string): Promise<boolean> {
    return waitingNow().includes(epicId) || Boolean(await EpicHoldObservation.exists({ epicId, ...UNCOUNTED, waiting: { $gt: 0 } })) || Boolean(await EpicHoldLedger.exists({ _id: epicId, waiting: { $gt: 0 } }))
}

const withoutHour = ({ metric }: HoldChange) => [metric.environment, metric.version, metric.mode, metric.event, metric.reason].join("|")

/** Junta as mudanças iguais. A contagem já enviada (`sealed`) não muda mais: o recibo dela vale para o valor que tinha. */
export function addHoldCounts(counts: readonly IEpicHoldCount[], changes: readonly HoldChange[]): IEpicHoldCount[] {
    const result = counts.map((item) => ({ ...item }))
    for (const { metric, count, durationMs } of changes) {
        const target = result.find((item) => !item.sealed && item.metric._id === metric._id)
        if (target) Object.assign(target, { count: target.count + count, durationMs: target.durationMs + durationMs })
        else result.push({ id: randomUUID(), metric, count, durationMs, sealed: false })
    }
    return result
}

/**
 * Registro cheio (contadores fora do ar por dias): junta as contagens de horas diferentes, mantendo quantidade e duração. Só as de antes
 * de `base`, que a conta não refaz mais: a correção desconta na hora original. O desconto pendente também fica na hora dele.
 */
export function compactHoldCounts(counts: readonly IEpicHoldCount[], base: Date | null): IEpicHoldCount[] {
    if (!base || counts.length <= HOLD_COUNTS_MAX) return [...counts]
    const result: IEpicHoldCount[] = []
    const merged = new Map<string, IEpicHoldCount>()
    for (const item of counts) {
        const settled = !item.sealed && item.count >= 0 && item.durationMs >= 0 && item.metric.hour.getTime() + HOUR_MS <= base.getTime()
        const target = settled ? merged.get(withoutHour(item)) : undefined
        if (target) {
            target.count += item.count
            target.durationMs += item.durationMs
            continue
        }
        const copy = { ...item }
        result.push(copy)
        if (settled) merged.set(withoutHour(item), copy)
    }
    return result
}

/** O que a conta refeita (`after`) muda em relação à anterior. */
function correction(before: readonly HoldChange[], after: readonly HoldChange[]): HoldChange[] {
    const net = new Map<string, HoldChange>()
    const add = ({ metric, count, durationMs }: HoldChange, sign: 1 | -1) => {
        const sum = net.get(metric._id)
        net.set(metric._id, { metric, count: (sum?.count ?? 0) + sign * count, durationMs: (sum?.durationMs ?? 0) + sign * durationMs })
    }
    for (const change of after) add(change, 1)
    for (const change of before) add(change, -1)
    return [...net.values()].filter((change) => change.count !== 0 || change.durationMs !== 0)
}

type Folded = Pick<IEpicHoldLedger, "at" | "holds">

/** Mudanças entre observações na ordem dos horários. Repetir o mesmo motivo, no mesmo processo ou em outro, não é mudança. */
function foldObservations(from: Folded, observations: readonly IEpicHoldObservation[]): Folded & { changes: HoldChange[] } {
    let { at, holds } = from
    const changes: HoldChange[] = []
    for (const observation of observations) {
        const { origin, reasons } = observation
        const count = (event: "held" | "unheld", reason: string, durationMs: number) => {
            if (origin) changes.push({ metric: executionMetricKey({ mode: origin.mode, event, reason: reason as ObservedHold }, observation.at, origin), count: 1, durationMs })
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
/** Pelo horário, com o mesmo desempate da consulta: a conta refeita segue a ordem da anterior. */
const inOrder = (observations: readonly IEpicHoldObservation[]) => [...observations].sort((a, b) => a.at.getTime() - b.at.getTime() || a.seq - b.seq || (a._id < b._id ? -1 : 1))

/** Observações mais antigas que isto saem depois de contadas. Muda de hora em hora, para não apagar uma por passada. */
const keepSince = () => new Date(Math.floor((Date.now() - HOLD_KEEP_MS) / HOUR_MS) * HOUR_MS)

/** Leva as observações do épico para o registro dele e soma o que falta nos contadores. */
async function drainLedger(epicId: string, horizon: Date, until: number): Promise<void> {
    // O registro antes das observações: se outro processo as contar no meio, a gravação abaixo não entra.
    const ledger = await EpicHoldLedger.findById(epicId).lean()
    // Contadas antes de uma queda e ainda sem a marca: saem antes da leitura, que é limitada e poderia não alcançá-las.
    if (ledger?.folded.length) await EpicHoldObservation.updateMany({ _id: { $in: ledger.folded }, ...UNCOUNTED }, { $set: { counted: true } })
    const fresh = (await EpicHoldObservation.find({ epicId, ...UNCOUNTED, at: { $lte: horizon } }).sort({ at: 1, seq: 1, _id: 1 }).limit(OBSERVATIONS_PER_DRAIN).lean()) as IEpicHoldObservation[]

    const last: Folded = { at: ledger?.at ?? null, holds: ledger?.holds ?? {} }
    let base: Folded = ledger?.base ?? last
    const kept = (range: { $lte?: Date } = {}) => EpicHoldObservation.find({ epicId, counted: true, at: { $gt: base.at ?? new Date(0), ...range } }).lean() as Promise<IEpicHoldObservation[]>
    const usable = fresh.filter((item) => !base.at || item.at > base.at)
    let folded: ReturnType<typeof foldObservations>
    if (last.at && usable[0] && usable[0].at <= last.at) {
        // Chegou observação de um período já contado: refaz a conta com ela e soma só a diferença.
        const before = await kept()
        folded = foldObservations(base, inOrder([...before, ...usable]))
        folded.changes = correction(foldObservations(base, inOrder(before)).changes, folded.changes)
    } else folded = foldObservations(last, usable)
    // O período dela não está mais guardado: fica registrado que faltou.
    for (const { at, origin } of fresh.filter((item) => !usable.includes(item))) {
        if (origin) folded.changes.push({ metric: executionMetricKey({ mode: origin.mode, event: "missed" }, at, origin), count: 1, durationMs: 0 })
        logger.warn({ epicId }, "[epicos] Observação de espera gravada tarde demais para entrar na conta")
    }
    // Com mais observações a contar, as antigas ainda podem ser necessárias.
    if (fresh.length < OBSERVATIONS_PER_DRAIN) {
        const cutoff = keepSince()
        const { at, holds } = foldObservations(base, inOrder([...(await kept({ $lte: cutoff })), ...usable.filter((item) => item.at <= cutoff)]))
        base = { at, holds }
    }

    const pending = compactHoldCounts(addHoldCounts(ledger?.counts ?? [], folded.changes), base.at)
    const sent = new Set(pending.filter((item) => item.sealed).map((item) => item.metric._id))
    // Uma contagem enviada por contador: enquanto ela não entra, as novas se juntam na seguinte.
    let room = SEALED_MAX - pending.filter((item) => item.sealed).length
    const counts = pending.map((item) => (item.sealed || sent.has(item.metric._id) || room-- <= 0 ? item : { ...item, sealed: true }))
    const { at, holds } = folded
    const fields = { rev: randomUUID(), at, holds, waiting: Object.keys(holds).length, base, counts, folded: idsOf(fresh) }
    const claimed = ledger ? (await EpicHoldLedger.updateOne({ _id: epicId, rev: ledger.rev }, { $set: fields })).matchedCount > 0 : await createLedger({ _id: epicId, ...fields })
    if (!claimed) return
    if (fresh.length) await EpicHoldObservation.updateMany({ _id: { $in: idsOf(fresh) } }, { $set: { counted: true } })
    if (base.at) await EpicHoldObservation.deleteMany({ epicId, counted: true, at: { $lte: base.at } })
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
            const epicIds = await Promise.all([
                EpicHoldObservation.distinct("epicId", { ...UNCOUNTED, at: { $lte: horizon } }),
                EpicHoldObservation.distinct("epicId", { counted: true, at: { $lte: keepSince() } }),
                EpicHoldLedger.distinct("_id", { "counts.0": { $exists: true } }),
            ])
            for (const epicId of rotation.order(new Set(epicIds.flat() as string[]), (id) => id)) {
                if (Date.now() >= until) return
                rotation.mark(epicId)
                await drainLedger(epicId, horizon, until).catch(failed)
            }
        } catch (error) {
            failed(error)
        }
    })
}
