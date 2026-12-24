import { dbConnect } from "@/lib/db"
import { PrognosticHealth, type IPrognosticHealth } from "@/lib/db/models/Prognostic"
import { currentHealth } from "../logic/health"
import type { HealthDto } from "../types"
import { loadEpicRef, loadEpicScope } from "./scope"

const iso = (date: Date) => new Date(date).toISOString()

/** Saúde atual de cada entrega: último resultado válido, última tentativa e publicações mais novas que ele. */
export async function getEpicHealth(epicId: string): Promise<HealthDto[]> {
    await dbConnect()
    const [{ deliveries }, saved] = await Promise.all([loadEpicScope(epicId, null), PrognosticHealth.find({ epicId }).lean<IPrognosticHealth[]>(), loadEpicRef(epicId)])
    const byTask = new Map(saved.map((item) => [item.taskId, item]))
    return deliveries.map(({ taskId, code, title, publishedAt, lastPublishedAt }) => {
        const { result, lastAttempt } = byTask.get(taskId) ?? { result: null, lastAttempt: null }
        return currentHealth({
            taskId,
            code,
            title,
            published: publishedAt !== null,
            lastPublishedAt,
            result: result && { ...result, at: iso(result.at), windowTo: iso(result.windowTo) },
            lastAttempt: lastAttempt && { ...lastAttempt, at: iso(lastAttempt.at) },
        })
    })
}
