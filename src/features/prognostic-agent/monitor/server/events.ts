import { PrognosticMonitor, PrognosticMonitorDay, type IPrognosticMonitor } from "@/lib/db/models/PrognosticMonitor"
import { publishAppEvent } from "@/lib/pusher/channels"
import { MAX_NOTICES, PROGNOSTIC_MONITOR_EVENT, type WaitReason } from "../constants"
import { newNotices } from "../logic/notices"
import type { MonitorEvent, NoticeDto } from "../types"

/** O que o acompanhamento avisa e conta. */

export async function publishMonitor(epicId: string, notice?: string): Promise<void> {
    const event: MonitorEvent = { epicId, ...(notice ? { notice } : {}) }
    await publishAppEvent(PROGNOSTIC_MONITOR_EVENT, { ...event })
}

/** Cada aviso sai uma vez: a chave é conferida na própria gravação. */
export async function addNotices(epicId: string, drafts: readonly Omit<NoticeDto, "at">[], now = new Date()): Promise<number> {
    if (drafts.length === 0) return 0
    const monitor = await PrognosticMonitor.findById(epicId).select({ notices: 1 }).lean<Pick<IPrognosticMonitor, "notices"> | null>()
    if (!monitor) return 0
    let given = 0
    for (const draft of newNotices(drafts, monitor.notices ?? [])) {
        const saved = await PrognosticMonitor.updateOne({ _id: epicId, "notices.key": { $ne: draft.key } }, { $push: { notices: { $each: [{ ...draft, at: now.toISOString() }], $slice: -MAX_NOTICES } } })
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
