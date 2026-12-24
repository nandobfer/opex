import { randomUUID } from "node:crypto"
import { EpicHoldLedger, type IEpicHold, type IEpicHoldCount } from "@/lib/db/models/EpicExecution"
import { logger } from "@/lib/logger"
import { applyHoldCounts } from "./telemetry"

/**
 * Registro das esperas de cada épico (OPE-274): o que segura cada entrega e o que falta somar nos contadores. Fica fora do épico e
 * da trava dos vínculos, então medir nunca regrava nem atrasa a pausa, o limite ou os cards.
 */

/** Contagens guardadas antes de as novas se juntarem às de outra hora. */
export const HOLD_COUNTS_MAX = 200
/** Contagens enviadas ao mesmo tempo: com os contadores fora do ar, as outras continuam abertas e se juntam. */
const SEALED_MAX = HOLD_COUNTS_MAX / 2
/** Prazo da soma em cada passada da rotina; o que faltar fica para a próxima. */
export const DRAIN_BUDGET_MS = 5_000
const WRITE_ATTEMPTS = 3
const LEDGERS_PER_RUN = 200

type Holds = Record<string, IEpicHold>
export type HoldChange = Pick<IEpicHoldCount, "metric" | "count" | "durationMs">

export interface HoldObservation {
    /** Última observação gravada quando esta começou; se mudou, outro processo observou depois. */
    base: string | null
    holds: Holds
    /** Mudanças que o banco recusou nas passadas anteriores. */
    counts: IEpicHoldCount[]
}

/** Observações recusadas pelo banco: a próxima parte delas, e não da gravada, para não perder a mudança que já se desfez. */
const unsaved = new Map<string, HoldObservation>()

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

/** Ler antes do retrato do épico, e fora da trava: assim um retrato antigo nunca substitui uma observação mais nova. */
export async function readHolds(epicId: string): Promise<HoldObservation> {
    const ledger = await EpicHoldLedger.findById(epicId).lean()
    const base = ledger?.observed ?? null
    const kept = unsaved.get(epicId)
    return kept?.base === base ? kept : { base, holds: ledger?.holds ?? {}, counts: [] }
}

/** Grava as esperas atuais e as mudanças a contar de uma vez só. `false` = não entrou, e vale observar de novo. Lança se o banco recusar. */
export async function saveHolds(epicId: string, from: HoldObservation, holds: Holds, changes: readonly HoldChange[]): Promise<boolean> {
    const next: HoldObservation = { base: from.base, holds, counts: addHoldCounts(from.counts, changes) }
    unsaved.set(epicId, next)
    for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt += 1) {
        const ledger = await EpicHoldLedger.findById(epicId).lean()
        if ((ledger?.observed ?? null) !== next.base) {
            // Outro processo observou no meio, com as mesmas mudanças: vale a contagem dele.
            unsaved.delete(epicId)
            return false
        }
        const fields = { observed: randomUUID(), rev: randomUUID(), holds, waiting: Object.keys(holds).length, counts: addHoldCounts(ledger?.counts ?? [], next.counts) }
        // A soma também mexe no registro: se ele mudou desde a leitura, junta de novo.
        const saved = ledger ? (await EpicHoldLedger.updateOne({ _id: epicId, rev: ledger.rev }, { $set: fields })).matchedCount > 0 : await createLedger(epicId, fields)
        if (!saved) continue
        unsaved.delete(epicId)
        return true
    }
    return false
}

async function createLedger(epicId: string, fields: { observed: string; rev: string; holds: Holds; waiting: number; counts: IEpicHoldCount[] }): Promise<boolean> {
    try {
        await EpicHoldLedger.create({ _id: epicId, ...fields, triedAt: new Date() })
        return true
    } catch (error) {
        // Outro processo criou o registro agora.
        if ((error as { code?: number }).code === 11000) return false
        throw error
    }
}

/** Épicos com esperas abertas ou com uma observação que o banco recusou. Nunca lança: a rotina conduz os outros mesmo assim. */
export async function epicsWithHolds(): Promise<string[]> {
    try {
        return [...((await EpicHoldLedger.distinct("_id", { waiting: { $gt: 0 } })) as string[]), ...unsaved.keys()]
    } catch (error) {
        logger.warn({ err: error }, "[epicos] Esperas abertas não consultadas; a próxima passada tenta de novo")
        return [...unsaved.keys()]
    }
}

export const hasHolds = async (epicId: string): Promise<boolean> => unsaved.has(epicId) || Boolean(await EpicHoldLedger.exists({ _id: epicId, waiting: { $gt: 0 } }))

/** Épico excluído: nada mais espera. O que já foi observado ainda é contado. */
export async function dropHolds(epicId: string): Promise<void> {
    unsaved.delete(epicId)
    await EpicHoldLedger.updateOne({ _id: epicId, waiting: { $gt: 0 } }, { $set: { holds: {}, waiting: 0, observed: randomUUID(), rev: randomUUID() } })
}

async function drainLedger(epicId: string, until: number): Promise<void> {
    const ledger = await EpicHoldLedger.findById(epicId).lean()
    if (!ledger) return
    const sent = new Set(ledger.counts.filter((item) => item.sealed).map((item) => item.metric._id))
    // Uma contagem enviada por contador: enquanto ela não entra, as novas se juntam na seguinte.
    let room = SEALED_MAX - ledger.counts.filter((item) => item.sealed).length
    const counts = ledger.counts.map((item) => (item.sealed || sent.has(item.metric._id) || room-- <= 0 ? item : { ...item, sealed: true }))
    const claimed = await EpicHoldLedger.updateOne({ _id: epicId, rev: ledger.rev }, { $set: { counts, rev: randomUUID(), triedAt: new Date() } })
    if (!claimed.matchedCount) return
    const done = await applyHoldCounts(counts.filter((item) => item.sealed), until)
    if (done.length) await EpicHoldLedger.updateOne({ _id: epicId }, { $pull: { counts: { id: { $in: done } } }, $set: { rev: randomUUID() } })
}

/** Soma as esperas pendentes nos contadores, dentro do prazo. Roda depois das filas: medir não atrasa nenhuma mesa. Nunca lança. */
export async function drainHoldCounts(): Promise<void> {
    const until = Date.now() + DRAIN_BUDGET_MS
    try {
        const ledgers = await EpicHoldLedger.find({ "counts.0": { $exists: true } }).sort({ triedAt: 1 }).limit(LEDGERS_PER_RUN).select({ _id: 1 }).lean()
        for (const { _id } of ledgers) {
            if (Date.now() >= until) return
            await drainLedger(_id, until)
        }
    } catch (error) {
        logger.warn({ err: error }, "[epicos] Esperas não contadas; a próxima passada tenta de novo")
    }
}
