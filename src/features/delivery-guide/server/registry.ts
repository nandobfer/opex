/** Gerações do guia vivas NESTE processo (SOMENTE servidor); o estado em si é decidido pelo batimento no banco. */

interface LiveGuide {
    workbenchId: string
    controller: AbortController
}

const store = globalThis as unknown as { __deliveryGuideRuns?: Map<string, LiveGuide>; __deliveryGuideLocks?: Map<string, Promise<unknown>> }
const live = (store.__deliveryGuideRuns ??= new Map())
const locks = (store.__deliveryGuideLocks ??= new Map())

export function registerRun(runId: string, workbenchId: string): AbortController {
    const controller = new AbortController()
    live.set(runId, { workbenchId, controller })
    return controller
}

export const releaseRun = (runId: string): void => void live.delete(runId)

/** Aborta as gerações vivas da mesa (exceto a da execução `except`). */
export function abortWorkbenchRuns(workbenchId: string, except?: string): void {
    for (const [runId, entry] of live) if (entry.workbenchId === workbenchId && runId !== except) entry.controller.abort()
}

/** Serializa, por mesa, "conferir a versão e reservar a geração". */
export async function withGuideLock<T>(workbenchId: string, task: () => Promise<T>): Promise<T> {
    const previous = locks.get(workbenchId) ?? Promise.resolve()
    const run = previous.catch(() => undefined).then(task)
    const tail = run.catch(() => undefined)
    locks.set(workbenchId, tail)
    try {
        return await run
    } finally {
        if (locks.get(workbenchId) === tail) locks.delete(workbenchId)
    }
}
