import { PrognosticRun, type IPrognosticRun } from "@/lib/db/models/Prognostic"
import { PrognosticMonitor, type IPrognosticMonitor } from "@/lib/db/models/PrognosticMonitor"
import type { MonitorState } from "../constants"
import { monitorState } from "../logic/state"

/** Estado de vários épicos de uma vez, para listas e para o grafo. */
export async function monitorStates(epicIds: readonly string[]): Promise<Map<string, MonitorState>> {
    if (epicIds.length === 0) return new Map()
    const [monitors, active] = await Promise.all([
        PrognosticMonitor.find({ _id: { $in: [...epicIds] }, state: { $ne: "disabled" } }).select({ state: 1, checkedAt: 1, wait: 1 }).lean<Pick<IPrognosticMonitor, "_id" | "state" | "checkedAt" | "wait">[]>(),
        PrognosticRun.find({ activeEpicId: { $in: [...epicIds] } }).select({ epicId: 1 }).lean<Pick<IPrognosticRun, "epicId">[]>(),
    ])
    const running = new Set(active.map(({ epicId }) => epicId))
    return new Map(monitors.map(({ _id, state, checkedAt, wait }) => [_id, monitorState({ stored: state, running: running.has(_id), checked: checkedAt !== null, wait: wait?.reason ?? null })]))
}
