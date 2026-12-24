import { DomainError } from "@/lib/api/route"
import { dbConnect } from "@/lib/db"
import { AgenticFork, AgenticWorkbench } from "@/lib/db/models/Agentic"
import { TaskRefinement } from "@/lib/db/models/Refinement"
import { loggerFor } from "@/lib/logger"
import { isFinalOutcome, RESTART_CONCURRENCY, RESTART_MAX_ATTEMPTS, restartDelayMs, type RestartOutcome } from "../restart-recovery"
import { restartRecoveryEnabled, restartStore, targetKey, type RestartTarget } from "./restart-state"

/**
 * Retomada automática depois de um reinício do Opex (OPE-281), só no servidor. No início do processo, a varredura marca as
 * execuções que caíram com o processo anterior e volta a acompanhá-las, sem tela aberta e sem reenviar a mensagem. Cada
 * execução é tratada à parte: a falha de uma não impede as demais.
 */

const log = loggerFor({ module: "agentic-restart" })

interface Job {
    target: RestartTarget
    attempts: number
    startedAt: number
}

/** Fila deste processo (em `globalThis`: o módulo pode existir em mais de um bundle). */
const QUEUE_KEY = Symbol.for("opex.restart-recovery.queue")
interface Queue {
    waiting: Job[]
    running: number
    /** A varredura ainda está marcando: ninguém começa antes de a ordem (builds primeiro) estar definida. */
    held: boolean
    totals: Record<string, number>
}
const holder = globalThis as unknown as Record<symbol, Queue | undefined>
const queue = (): Queue => (holder[QUEUE_KEY] ??= { waiting: [], running: 0, held: false, totals: {} })

interface Recoverer {
    recover: (id: string) => Promise<RestartOutcome>
    exhaust: (id: string) => Promise<void>
    markLost: (id: string) => Promise<void>
}

/** Fluxo de cada tipo de execução, sob demanda. */
async function recovererFor(kind: RestartTarget["kind"]): Promise<Recoverer> {
    if (kind === "workbench") {
        const workflow = await import("./workflow")
        return { recover: workflow.recoverWorkbench, exhaust: workflow.exhaustWorkbenchRestart, markLost: workflow.markLostWorkbench }
    }
    if (kind === "refinement") {
        const refinement = await import("@/features/refinement/server/service")
        return { recover: refinement.recoverRefinement, exhaust: refinement.exhaustRefinementRestart, markLost: refinement.markLostRefinement }
    }
    const forks = await import("./forks")
    return { recover: forks.recoverFork, exhaust: forks.exhaustForkRestart, markLost: forks.markLostFork }
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Coloca a execução na fila da retomada; a que já está nela não entra de novo. */
export function enqueueRestart(target: RestartTarget): void {
    if (!restartRecoveryEnabled()) return
    const { targets } = restartStore()
    const key = targetKey(target)
    if (targets.has(key)) return
    targets.add(key)
    queue().waiting.push({ target, attempts: 0, startedAt: Date.now() })
    pump()
}

function pump(): void {
    const state = queue()
    while (!state.held && state.running < RESTART_CONCURRENCY && state.waiting.length) {
        const job = state.waiting.shift()!
        state.running += 1
        void runJob(job).finally(() => {
            state.running -= 1
            pump()
        })
    }
}

/** Uma tentativa. A espera até a próxima fica fora do limite de execuções simultâneas. Nunca lança. */
async function runJob(job: Job): Promise<void> {
    const { target } = job
    job.attempts += 1
    let outcome: RestartOutcome = "transient"
    let reason: string | null = null
    try {
        outcome = await (await recovererFor(target.kind)).recover(target.id)
    } catch (error) {
        reason = errorText(error)
        // A execução foi excluída no meio do caminho.
        if (error instanceof DomainError && error.status === 404) outcome = "superseded"
    }
    if (isFinalOutcome(outcome)) return finish(job, outcome, reason)
    if (job.attempts >= RESTART_MAX_ATTEMPTS) {
        try {
            await (await recovererFor(target.kind)).exhaust(target.id)
        } catch (error) {
            reason = errorText(error)
        }
        return finish(job, "exhausted", reason)
    }
    const delay = restartDelayMs(job.attempts)
    log.info({ ...target, attempt: job.attempts, delayMs: delay, reason }, "[agentic-restart] OpenCode indisponível; nova tentativa agendada")
    const timer = setTimeout(() => {
        queue().waiting.push(job)
        pump()
    }, delay)
    timer.unref?.()
}

function finish(job: Job, outcome: RestartOutcome | "exhausted", reason: string | null): void {
    const { targets } = restartStore()
    targets.delete(targetKey(job.target))
    const { totals } = queue()
    totals[outcome] = (totals[outcome] ?? 0) + 1
    const data = { ...job.target, outcome, attempts: job.attempts, durationMs: Date.now() - job.startedAt, reason }
    if (outcome === "exhausted" || outcome === "nothing") log.warn(data, `[agentic-restart] ${job.target.code ?? job.target.id}: execução não retomada depois do reinício`)
    else log.info(data, `[agentic-restart] ${job.target.code ?? job.target.id}: ${outcome === "resumed" ? "execução retomada depois do reinício" : "outro acompanhamento assumiu a execução"}`)
    if (targets.size) return
    log.info({ ...totals }, "[agentic-restart] Retomada concluída")
    queue().totals = {}
}

/** Marca o que caiu com o processo anterior e devolve tudo o que espera a retomada, inclusive de reinícios anteriores. */
async function sweep(): Promise<RestartTarget[]> {
    await dbConnect()
    const fields = { _id: 1 }
    const running = { runState: "running" }
    const [refinements, workbenches, forks] = await Promise.all([TaskRefinement.find(running).select(fields).lean(), AgenticWorkbench.find(running).select(fields).lean(), AgenticFork.find(running).select(fields).lean()])
    // Refinamentos antes das mesas: a mesa em "Refinando" espelha o estado do refinamento.
    const lost: Pick<RestartTarget, "kind" | "id">[] = [
        ...refinements.map((doc) => ({ kind: "refinement" as const, id: String(doc._id) })),
        ...workbenches.map((doc) => ({ kind: "workbench" as const, id: String(doc._id) })),
        ...forks.map((doc) => ({ kind: "fork" as const, id: String(doc._id) })),
    ]
    for (const { kind, id } of lost) {
        try {
            await (await recovererFor(kind)).markLost(id)
        } catch (error) {
            log.warn({ kind, id, err: errorText(error) }, "[agentic-restart] Falha ao conferir a execução")
        }
    }
    const pending = { runState: "interrupted", "restart.status": "pending" as const }
    const [pendingRefinements, pendingWorkbenches, pendingForks] = await Promise.all([
        TaskRefinement.find(pending).select({ taskCode: 1 }).lean(),
        AgenticWorkbench.find(pending).select({ taskCode: 1, stage: 1 }).lean(),
        AgenticFork.find(pending).select({ taskCode: 1, number: 1 }).lean(),
    ])
    const targets: RestartTarget[] = pendingWorkbenches.map((doc) => ({ kind: "workbench", id: String(doc._id), code: doc.taskCode, stage: doc.stage }))
    // Builds primeiro: enquanto um deles espera a retomada, a fila global de builds fica parada.
    targets.sort((a, b) => Number(b.stage === "building") - Number(a.stage === "building"))
    return [
        ...targets,
        ...pendingRefinements.map((doc) => ({ kind: "refinement" as const, id: String(doc._id), code: doc.taskCode, stage: "refining" })),
        ...pendingForks.map((doc) => ({ kind: "fork" as const, id: String(doc._id), code: doc.taskCode, stage: `fork ${doc.number}` })),
    ]
}

/** Varredura com novas tentativas (o banco pode demorar a responder no início). Nunca lança. */
async function runSweep(): Promise<void> {
    const state = queue()
    state.held = true
    try {
        for (let attempt = 1; ; attempt++) {
            try {
                const targets = await sweep()
                const { targets: known } = restartStore()
                // A ordem da varredura vale sobre a de quem entrou por uma leitura no meio dela.
                const order = new Map(targets.map((target, index) => [targetKey(target), index]))
                for (const target of targets) if (!known.has(targetKey(target))) enqueueRestart(target)
                state.waiting.sort((a, b) => (order.get(targetKey(a.target)) ?? order.size) - (order.get(targetKey(b.target)) ?? order.size))
                log.info({ found: targets.length }, targets.length ? `[agentic-restart] ${targets.length} execução(ões) a retomar depois do reinício` : "[agentic-restart] Nenhuma execução a retomar")
                return
            } catch (error) {
                log.warn({ err: errorText(error), attempt }, "[agentic-restart] Falha na varredura do início")
                if (attempt >= RESTART_MAX_ATTEMPTS) return
                await new Promise<void>((resolve) => setTimeout(resolve, restartDelayMs(attempt)).unref?.())
            }
        }
    } finally {
        state.held = false
        pump()
    }
}

/** Chamada uma vez no início do servidor (`instrumentation.ts`); não segura o boot. */
export function startRestartRecovery(): void {
    if (!restartRecoveryEnabled()) return
    const store = restartStore()
    if (store.sweep) return
    store.sweepStartedAt = Date.now()
    store.sweep = runSweep()
}
