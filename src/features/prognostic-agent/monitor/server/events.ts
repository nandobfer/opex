import { PrognosticMonitor, PrognosticMonitorDay } from "@/lib/db/models/PrognosticMonitor"
import { publishAppEvent } from "@/lib/pusher/channels"
import { MAX_NOTICES, PROGNOSTIC_MONITOR_EVENT, type WaitReason } from "../constants"
import type { MonitorEvent, NoticeDto } from "../types"

/** O que o acompanhamento avisa e conta. */

export async function publishMonitor(epicId: string, notice?: string): Promise<void> {
    const event: MonitorEvent = { epicId, ...(notice ? { notice } : {}) }
    await publishAppEvent(PROGNOSTIC_MONITOR_EVENT, { ...event })
}

/** Cada aviso sai uma vez: a chave é conferida e guardada na própria gravação, separada da lista que a tela mostra. */
export async function addNotices(epicId: string, drafts: readonly Omit<NoticeDto, "at">[], now = new Date()): Promise<number> {
    let given = 0
    for (const draft of drafts) {
        const saved = await PrognosticMonitor.updateOne({ _id: epicId, noticeKeys: { $ne: draft.key } }, { $addToSet: { noticeKeys: draft.key }, $push: { notices: { $each: [{ ...draft, at: now.toISOString() }], $slice: -MAX_NOTICES } } })
        if (saved.modifiedCount === 0) continue
        given++
        await publishMonitor(epicId, draft.key)
    }
    return given
}

/** Dia em São Paulo. */
export const dayKey = (at: Date) => new Date(at.getTime() - 3 * 3_600_000).toISOString().slice(0, 10)

export async function countDay(now: Date, { started = 0, failures = 0, checks = 0, wait }: { started?: number; failures?: number; checks?: number; wait?: WaitReason }): Promise<void> {
    await PrognosticMonitorDay.updateOne({ _id: dayKey(now) }, { $inc: { checks, started, failures, ...(wait ? { [`waits.${wait}`]: 1 } : {}) } }, { upsert: true })
}
