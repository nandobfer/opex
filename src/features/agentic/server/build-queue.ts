import { dbConnect } from "@/lib/db"
import { AgenticWorkbench, type IAgenticWorkbench } from "@/lib/db/models/Agentic"
import { logger } from "@/lib/logger"
import { acquireBuildLease, BUILD_LEASE_TTL_MS, isBuildLeased, newLeaseOwner, releaseBuildLease, renewBuildLease, type LeaseJob } from "./build-lease"
import { isWorkbenchActive } from "./hub"
import { restartRecoveryEnabled, restartStore, targetKey, waitRestartSweep } from "./restart-state"

/**
 * Fila **global** do build: uma mesa que termina a implementação entra em `build_queued` e espera a
 * vez. Um único build roda por vez em toda a máquina: o motor (`pumpBuildQueue`) só inicia o próximo
 * quando não há nenhum turno de build **vivo neste processo**.
 *
 * A fila é **derivada** (sem coleção própria) — mesas em `build_queued`, na ordem de chegada
 * (`buildQueuedAt`, FIFO). O motor roda em segundo plano no servidor e é acionado no fim da
 * implementação, no fim de cada build (sucesso ou falha) e pela rotina `agentic-queue-pump` (Crons),
 * que cobre reinícios. O import do workflow é **dinâmico** para evitar ciclo estático (o workflow
 * importa este módulo estaticamente).
 */

/** Builds de fora das mesas (ex.: deploy de Ambientes): em andamento neste processo e a vez entre eles. */
const EXTERNAL_KEY = Symbol.for("opex.build-queue.external")
const externalStore = globalThis as unknown as Record<symbol, { active: number; turn: Promise<void> } | undefined>
const external = () => (externalStore[EXTERNAL_KEY] ??= { active: 0, turn: Promise.resolve() })

/** A fila global (Servidor do Opex, com as mesas). Outros servidores dos Ambientes têm a própria fila (OPE-242). */
export const OPEX_BUILD_QUEUE = "opex"
const QUEUES_KEY = Symbol.for("opex.build-queue.servers")
const queuesStore = globalThis as unknown as Record<symbol, Map<string, { active: number; turn: Promise<void> }> | undefined>
const serverQueue = (queue: string) => {
    const queues = (queuesStore[QUEUES_KEY] ??= new Map())
    let state = queues.get(queue)
    if (!state) {
        state = { active: 0, turn: Promise.resolve() }
        queues.set(queue, state)
    }
    return state
}

/**
 * Build em outra fila (servidor remoto dos Ambientes): FIFO entre os builds dela neste processo, sem olhar as mesas, e
 * uma reserva no banco (`build-lease`) para os outros processos no mesmo servidor (produção e prévias) esperarem a vez.
 */
async function runInServerQueue<T>(queue: string, run: () => Promise<T>, options: { pollMs?: number; signal?: AbortSignal } & LeaseJob): Promise<T> {
    const state = serverQueue(queue)
    const previous = state.turn
    let done!: () => void
    state.turn = new Promise<void>((resolve) => (done = resolve))
    try {
        await previous
        const owner = newLeaseOwner()
        while (!(await acquireBuildLease(queue, owner, options))) {
            if (options.signal?.aborted) throw new Error("Build cancelado na fila")
            await new Promise((resolve) => setTimeout(resolve, options.pollMs ?? 2_000))
        }
        // A reserva segue viva enquanto o build roda (renovada a cada terço do prazo).
        const renew = setInterval(() => {
            void renewBuildLease(queue, owner).then((ok) => ok || logger.warn({ queue }, "[agentic-build-queue] A reserva da fila venceu durante o build"), (error: unknown) => logger.warn({ err: error, queue }, "[agentic-build-queue] Falha ao renovar a reserva da fila"))
        }, BUILD_LEASE_TTL_MS / 3)
        renew.unref?.()
        state.active += 1
        try {
            return await run()
        } finally {
            state.active -= 1
            clearInterval(renew)
            await releaseBuildLease(queue, owner).catch((error: unknown) => logger.warn({ err: error, queue }, "[agentic-build-queue] Falha ao liberar a reserva da fila"))
        }
    } finally {
        done()
    }
}

/**
 * Roda um build de fora das mesas na vez da fila global: um externo por vez, depois de nenhum build de
 * mesa estar em andamento; ocupa a vez durante `run` e, ao terminar, aciona a fila das mesas. Com `queue`
 * (outro servidor dos Ambientes, OPE-242), a vez é a da fila daquele servidor: servidores diferentes buildam em paralelo.
 */
export async function runExclusiveBuild<T>(run: () => Promise<T>, options: { pollMs?: number; signal?: AbortSignal; queue?: string } & LeaseJob = {}): Promise<T> {
    if (options.queue && options.queue !== OPEX_BUILD_QUEUE) return runInServerQueue(options.queue, run, options)
    const pollMs = options.pollMs ?? 5_000
    const state = external()
    const previous = state.turn
    let done!: () => void
    state.turn = new Promise<void>((resolve) => (done = resolve))
    try {
        await previous
        while (await isBuildActive()) {
            if (options.signal?.aborted) throw new Error("Build cancelado na fila")
            await new Promise((resolve) => setTimeout(resolve, pollMs))
        }
        state.active += 1
        try {
            return await run()
        } finally {
            state.active -= 1
            void pumpBuildQueue()
        }
    } finally {
        done()
    }
}

/**
 * Um build está em andamento? Na fila global, conta a mesa `building`/`running` com turno vivo neste processo e os
 * builds externos; em outra fila (servidor dos Ambientes), os builds dela neste processo e a reserva de outro processo.
 * O build que caiu com o reinício e espera a retomada também conta (OPE-281): o comando dele pode seguir rodando no host.
 */
export async function isBuildActive(queue: string = OPEX_BUILD_QUEUE): Promise<boolean> {
    if (queue !== OPEX_BUILD_QUEUE) return serverQueue(queue).active > 0 || isBuildLeased(queue)
    if (external().active > 0) return true
    if (restartRecoveryEnabled()) {
        await waitRestartSweep()
        const { targets } = restartStore()
        const recovering = targets.size ? await AgenticWorkbench.find({ stage: "building", runState: "interrupted", "restart.status": "pending" }).select({ _id: 1, previewBuild: 1 }).lean() : []
        if (recovering.some((item) => item.previewBuild?.method !== "github" && targets.has(targetKey({ kind: "workbench", id: String(item._id) })))) return true
    }
    const building = await AgenticWorkbench.find({ stage: "building", runState: "running" }).select({ _id: 1, previewBuild: 1 }).lean()
    return building.some((item) => item.previewBuild?.method !== "github" && isWorkbenchActive(String(item._id)))
}

/** Mesas aguardando a vez do build, na ordem de chegada (FIFO). */
export async function waitingBuilds(): Promise<IAgenticWorkbench[]> {
    await dbConnect()
    return AgenticWorkbench.find({ stage: "build_queued" }).sort({ buildQueuedAt: 1, _id: 1 }).lean()
}

/** Posição 1-based na fila por mesa (vazio quando não há ninguém aguardando). */
export async function buildQueuePositions(): Promise<Map<string, number>> {
    const queue = await waitingBuilds()
    return new Map(queue.map((item, index) => [String(item._id), index + 1]))
}

/** Posição 1-based da mesa na fila do build (`null` quando ela não está aguardando a vez). */
export async function buildQueuePosition(workbenchId: string): Promise<number | null> {
    return (await buildQueuePositions()).get(workbenchId) ?? null
}

let pumpChain: Promise<void> | null = null

/**
 * Processa a fila global do build. Serializado (chain em memória) para nunca iniciar dois builds;
 * nunca lança. Acionado pelo workflow e pela rotina `agentic-queue-pump`.
 */
export function pumpBuildQueue(): Promise<void> {
    const previous = pumpChain ?? Promise.resolve()
    const next = previous.then(() => runBuildPump()).catch(() => undefined)
    pumpChain = next
    return next
}

/** Inicia o próximo build da fila se não houver nenhum em andamento. Nunca lança. */
async function runBuildPump(): Promise<void> {
    try {
        await dbConnect()
        if (await isBuildActive()) return
        // Recriação do builder do servidor adiada por um build (Ambientes): roda antes de a próxima mesa
        // começar, senão seria sempre passada para trás. Import dinâmico (Ambientes importa este módulo).
        await import("@/features/environments/server/builder")
            .then(({ runPendingBuilderRecreate }) => runPendingBuilderRecreate())
            .catch((error: unknown) => logger.warn({ err: error }, "[agentic-build-queue] Falha na recriação pendente do builder"))
        // Import dinâmico: o workflow depende deste módulo (busca posições e dispara o motor).
        const { startBuildTurn } = await import("./workflow")
        for (const item of await waitingBuilds()) {
            try {
                // `false` = a mesa saiu da fila (ex.: o usuário pediu correção); tenta a próxima.
                if (await startBuildTurn(String(item._id))) break
            } catch (error) {
                logger.warn({ err: error, workbenchId: String(item._id) }, "[agentic-build-queue] Build não iniciado para a mesa da fila")
                break
            }
        }
    } catch (error) {
        logger.error({ err: error }, "[agentic-build-queue] Falha ao processar a fila do build")
    }
}
