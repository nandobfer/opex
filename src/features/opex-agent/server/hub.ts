import { applyLiveLine, startLiveMessage } from "../live-message"
import type { IOpexFileRef } from "@/lib/db/models/Opex"
import type { OpexLiveMessage, OpexMessageKind, OpexMessageWatchRef, OpexStreamLine } from "../types"

/**
 * Barramento em memória dos turnos do Agente Opex (um processo Node, em `globalThis` para sobreviver
 * ao recarregamento do `next dev`). Guarda o retrato da resposta em andamento — enviado a quem
 * conecta no meio do turno — e repassa cada linha aos ouvintes da sessão. A mensagem só vai ao banco
 * no fim do turno.
 */

type Listener = (line: OpexStreamLine) => void

export interface OpexFollowUp {
    /** Texto enviado ao modelo. */
    text: string
    kind: OpexMessageKind
    /** Texto exibido no chat (padrão: o próprio `text`). */
    display?: string
    /** Arquivos enviados antes (`POST …/files`) que vão nesta mensagem. */
    fileIds?: string[]
    /** Job agendado que disparou a mensagem (o fim do turno conclui o job). */
    job?: { id: string; title: string }
    /** Observações que acordaram o agente (`kind: "event"`, OPE-194): o início do turno as marca como entregues. */
    watch?: OpexMessageWatchRef
    /**
     * Plugins com a prévia ligada no navegador que originou o turno (OPE-172): o turno seguinte e a
     * confirmação resolvem as ferramentas de plugin no mesmo canal (preview ou stable).
     */
    previewPlugins?: string[]
}

/** Mensagem aceita durante a execução (OPE-280), já gravada, a caminho do modelo. */
export interface OpexSteerEntry {
    id: string
    text: string
    files: IOpexFileRef[]
    /** Conteúdo no formato da AI SDK, com os arquivos como marcadores `opex-file`. */
    content: unknown
}

type SteerSink = (entry: OpexSteerEntry) => void

interface LiveTurn {
    controller: AbortController
    live: OpexLiveMessage
    /** Quem entrega as mensagens ao modelo; sem ele (turno em preparação), elas esperam em `steers`. */
    sink?: SteerSink
    steers?: OpexSteerEntry[]
}

interface HubState {
    turns: Map<string, LiveTurn>
    listeners: Map<string, Set<Listener>>
    /** Mensagens que chegaram durante um turno (ex.: decisão de uma confirmação). */
    queues: Map<string, OpexFollowUp[]>
    /** Sessões reservadas cujo turno ainda não está em `turns`. */
    starting?: Set<string>
    /** Trava por sessão: iniciar turno, aceitar mensagem e encerrar o turno, um por vez. */
    locks?: Map<string, Promise<unknown>>
}

const globalHub = globalThis as unknown as { __opexHub?: HubState }
const hub: HubState = (globalHub.__opexHub ??= { turns: new Map(), listeners: new Map(), queues: new Map() })
const starting = (hub.starting ??= new Set())
const locks = (hub.locks ??= new Map())

/**
 * Executa `task` com a sessão travada (um processo). Não é reentrante: quem já está dentro da trava chama as funções
 * internas, sem pedir a trava de novo.
 */
export async function withSessionLock<T>(sessionId: string, task: () => Promise<T>): Promise<T> {
    const run = (locks.get(sessionId) ?? Promise.resolve()).then(task, task)
    const settled = run.then(
        () => undefined,
        () => undefined,
    )
    locks.set(sessionId, settled)
    try {
        return await run
    } finally {
        if (locks.get(sessionId) === settled) locks.delete(sessionId)
    }
}

/** Marca a sessão como "iniciando": reservada no banco, com o turno ainda fora da memória. */
export function markTurnStarting(sessionId: string): () => void {
    starting.add(sessionId)
    return () => void starting.delete(sessionId)
}

export function isTurnStarting(sessionId: string): boolean {
    return starting.has(sessionId)
}

function emit(sessionId: string, line: OpexStreamLine): void {
    for (const listener of hub.listeners.get(sessionId) ?? []) {
        try {
            listener(line)
        } catch {
            // ouvinte com problema não derruba os demais
        }
    }
}

export function isTurnActive(sessionId: string): boolean {
    return hub.turns.has(sessionId)
}

export function liveMessageOf(sessionId: string): OpexLiveMessage | null {
    return hub.turns.get(sessionId)?.live ?? null
}

/** Marca o turno como ativo e avisa os ouvintes (`turn-start`). `absorbed`: mensagens que esperavam e abrem o turno. */
export function beginTurn(sessionId: string, messageId: string, controller: AbortController, absorbed: readonly string[] = []): void {
    const startedAt = new Date().toISOString()
    hub.turns.set(sessionId, { controller, live: startLiveMessage(messageId, startedAt, absorbed) })
    emit(sessionId, { type: "turn-start", messageId, startedAt, ...(absorbed.length ? { absorbed: [...absorbed] } : {}) })
}

/** Repassa a mensagem ao turno em andamento, ou a guarda até ele poder receber. */
export function pushSteer(sessionId: string, entry: OpexSteerEntry): void {
    const turn = hub.turns.get(sessionId)
    if (!turn) return
    if (turn.sink) turn.sink(entry)
    else turn.steers = [...(turn.steers ?? []), entry]
}

/** Liga (ou, com `null`, desliga) a entrega do turno; ao ligar, as que esperavam saem na ordem. */
export function setSteerSink(sessionId: string, controller: AbortController, sink: SteerSink | null): void {
    const turn = hub.turns.get(sessionId)
    if (!turn || turn.controller !== controller) return
    turn.sink = sink ?? undefined
    if (!sink) return
    const waiting = turn.steers ?? []
    turn.steers = []
    waiting.forEach(sink)
}

/** Linha do turno em andamento: atualiza o retrato e repassa. */
export function publishLine(sessionId: string, line: OpexStreamLine): void {
    const turn = hub.turns.get(sessionId)
    if (turn) {
        const next = applyLiveLine(turn.live, line)
        if (next) turn.live = next
    }
    emit(sessionId, line)
}

export function endTurn(sessionId: string, controller: AbortController, line: Extract<OpexStreamLine, { type: "turn-end" }>): void {
    if (hub.turns.get(sessionId)?.controller === controller) hub.turns.delete(sessionId)
    emit(sessionId, line)
}

export function abortTurn(sessionId: string, reason: string): boolean {
    const turn = hub.turns.get(sessionId)
    if (!turn) return false
    turn.controller.abort(new Error(reason))
    return true
}

export function subscribeSession(sessionId: string, listener: Listener): () => void {
    const set = hub.listeners.get(sessionId) ?? new Set()
    set.add(listener)
    hub.listeners.set(sessionId, set)
    return () => {
        set.delete(listener)
        if (!set.size) hub.listeners.delete(sessionId)
    }
}

export function enqueueFollowUp(sessionId: string, followUp: OpexFollowUp): void {
    hub.queues.set(sessionId, [...(hub.queues.get(sessionId) ?? []), followUp])
}

export function takeFollowUp(sessionId: string): OpexFollowUp | null {
    const queue = hub.queues.get(sessionId)
    const next = queue?.shift() ?? null
    if (queue && !queue.length) hub.queues.delete(sessionId)
    return next
}

/** O job está na fila de alguma sessão (esperando o turno atual terminar)? */
export function hasQueuedJob(jobId: string): boolean {
    for (const queue of hub.queues.values()) if (queue.some((item) => item.job?.id === jobId)) return true
    return false
}

/** A observação está na fila de alguma sessão (esperando o turno atual terminar)? */
export function hasQueuedWatch(watchId: string): boolean {
    for (const queue of hub.queues.values()) if (queue.some((item) => item.watch?.ids.includes(watchId))) return true
    return false
}

/** Sessão excluída: interrompe e esquece. */
export function forgetSession(sessionId: string): void {
    abortTurn(sessionId, "Sessão excluída")
    hub.turns.delete(sessionId)
    hub.queues.delete(sessionId)
}
