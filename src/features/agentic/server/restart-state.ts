import { isPreviewInstance } from "@/lib/instance"
import { currentRunOwner } from "@/lib/process-id"
import { logger } from "@/lib/logger"
import type { RunObserver } from "../restart-recovery"

/**
 * Ponte entre quem descobre uma execução perdida (mesa, refinamento e fork) e a retomada automática (OPE-281). Fica à
 * parte de `restart-recovery.ts`, que importa os fluxos, para não criar ciclo. O estado mora em `globalThis`: o Next pode
 * carregar o módulo em mais de um bundle do mesmo processo.
 */

export interface RestartTarget {
    kind: "workbench" | "refinement" | "fork"
    id: string
    /** Para o log. */
    code?: string
    stage?: string
}

interface RestartStore {
    /** Varredura do início do servidor (`null` = este processo não faz a retomada). */
    sweep: Promise<void> | null
    sweepStartedAt: number
    /** Execuções na fila da retomada (`kind:id`), da entrada ao desfecho. */
    targets: Set<string>
    /** Reconexões em andamento, por execução. */
    attempts: Map<string, Promise<unknown>>
}

const STORE_KEY = Symbol.for("opex.restart-recovery")
const holder = globalThis as unknown as Record<symbol, RestartStore | undefined>
export const restartStore = (): RestartStore => (holder[STORE_KEY] ??= { sweep: null, sweepStartedAt: 0, targets: new Set(), attempts: new Map() })

export const targetKey = (target: Pick<RestartTarget, "kind" | "id">): string => `${target.kind}:${target.id}`

/** A retomada roda só no Opex original: nunca em desenvolvimento, no build nem numa prévia (banco compartilhado). */
export const restartRecoveryEnabled = (): boolean => process.env.NODE_ENV === "production" && process.env.NEXT_PHASE !== "phase-production-build" && !isPreviewInstance()

export const runObserver = (): RunObserver => currentRunOwner()

/** Entrega uma execução marcada `pending` à retomada, em segundo plano (repetir o mesmo alvo não faz nada). */
export function requestRestartRecovery(target: RestartTarget): void {
    if (!restartRecoveryEnabled()) return
    void import("./restart-recovery")
        .then((recovery) => recovery.enqueueRestart(target))
        .catch((error: unknown) => logger.warn({ err: error, ...target }, "[agentic-restart] Falha ao agendar a retomada"))
}

/** Uma reconexão por execução de cada vez: a do servidor, a do navegador e o clique dividem a mesma tentativa. */
export function shareReconnect<T>(key: string, run: () => Promise<T>): Promise<T> {
    const { attempts } = restartStore()
    const running = attempts.get(key) as Promise<T> | undefined
    if (running) return running
    const attempt = run().finally(() => attempts.delete(key))
    attempts.set(key, attempt)
    return attempt
}

const SWEEP_WAIT_MS = 30_000

/** Espera a varredura inicial (até 30 s do início dela): antes disso, um build que caiu ainda não aparece como pendente. */
export async function waitRestartSweep(): Promise<void> {
    const { sweep, sweepStartedAt } = restartStore()
    const left = sweepStartedAt + SWEEP_WAIT_MS - Date.now()
    if (!sweep || left <= 0) return
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([sweep, new Promise<void>((resolve) => (timer = setTimeout(resolve, left)))])
    clearTimeout(timer)
}
