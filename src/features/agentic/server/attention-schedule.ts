import { isPreviewInstance } from "@/lib/instance"
import { logger } from "@/lib/logger"

/**
 * Agenda da observação das mesas (OPE-286), à parte de `attention.ts` para `publishAgentic` não carregar os modelos. O
 * estado mora em `globalThis`: o Next pode carregar o módulo em mais de um bundle do mesmo processo.
 */

/** Espera sem novas mudanças antes de observar: descarta estados de passagem. */
export const ATTENTION_SETTLE_MS = 5_000
/** Mudanças seguidas não adiam a observação além disto. */
export const ATTENTION_MAX_WAIT_MS = 20_000

interface Scheduled {
    timer: ReturnType<typeof setTimeout>
    since: number
}

const STORE_KEY = Symbol.for("opex.workbench-attention")
const holder = globalThis as unknown as Record<symbol, Map<string, Scheduled> | undefined>
const scheduled = (): Map<string, Scheduled> => (holder[STORE_KEY] ??= new Map())

/** Só o Opex original observa e avisa: a prévia usa o mesmo banco. */
export const attentionEnabled = (): boolean => process.env.NODE_ENV === "production" && process.env.NEXT_PHASE !== "phase-production-build" && !isPreviewInstance()

const CHANGES_KEY = Symbol.for("opex.workbench-attention-changes")
const counters = globalThis as unknown as Record<symbol, Map<string, number> | undefined>

/** Quantas mudanças da mesa este processo já publicou: responde na hora, sem banco, se ela mudou desde uma leitura. */
export const attentionChanges = (workbenchId: string): number => counters[CHANGES_KEY]?.get(workbenchId) ?? 0

/** Agenda a observação da mesa em segundo plano. Nunca lança nem segura quem chamou. */
export function scheduleAttention(workbenchId: unknown): void {
    if (typeof workbenchId !== "string" || !workbenchId || !attentionEnabled()) return
    ;(counters[CHANGES_KEY] ??= new Map()).set(workbenchId, attentionChanges(workbenchId) + 1)
    const store = scheduled()
    const current = store.get(workbenchId)
    if (current) clearTimeout(current.timer)
    const since = current?.since ?? Date.now()
    const timer = setTimeout(
        () => {
            store.delete(workbenchId)
            void import("./attention")
                .then(({ observeWorkbench }) => observeWorkbench(workbenchId))
                .catch((error: unknown) => logger.warn({ err: error, workbenchId }, "[agentic-attention] Falha ao observar a mesa"))
        },
        Math.max(0, Math.min(ATTENTION_SETTLE_MS, since + ATTENTION_MAX_WAIT_MS - Date.now())),
    )
    timer.unref?.()
    store.set(workbenchId, { timer, since })
}

export const isAttentionScheduled = (workbenchId: string): boolean => scheduled().has(workbenchId)
