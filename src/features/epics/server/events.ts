import { runAfterResponse } from "@/lib/after-response"
import { publishAppEvent } from "@/lib/pusher/channels"
import { EPIC_UPDATED_EVENT, TASK_DEPENDENCIES_UPDATED_EVENT, type EpicChange } from "../constants"

/** Eventos dos épicos (só `private-app`; nada disto vai para o portal do cliente). */
export async function publishEpicUpdated(epicId: string, change: EpicChange): Promise<void> {
    await publishAppEvent(EPIC_UPDATED_EVENT, { epicId, change })
}

/** Filhas que podem ter sido liberadas: as que estão na coluna da fila disputam a vaga na hora. */
export function wakeQueues(taskIds: readonly string[]): void {
    if (!taskIds.length) return
    runAfterResponse("epics-queue", async () => {
        const { notifyTasksColumnChanged } = await import("@/features/agentic/server/queue")
        await notifyTasksColumnChanged([...taskIds])
    })
}

/** Limite de ids por evento (o Pusher aceita até 10 KB); acima disso a tela relê tudo do mesmo jeito. */
const MAX_IDS = 200

export async function publishDependenciesUpdated(taskIds: readonly string[]): Promise<void> {
    const ids = [...new Set(taskIds)]
    if (ids.length) await publishAppEvent(TASK_DEPENDENCIES_UPDATED_EVENT, { taskIds: ids.slice(0, MAX_IDS) })
}
