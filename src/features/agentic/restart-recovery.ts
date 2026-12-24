/**
 * Retomada automática depois de um reinício do Opex (OPE-281): regras puras, sem banco nem rede. A varredura e as
 * tentativas ficam em `server/restart-recovery.ts`.
 */

/** Batimento mais novo que isto prova que outro processo ainda acompanha o turno. */
export const RUN_HEARTBEAT_FRESH_MS = 90_000
export const RESTART_MAX_ATTEMPTS = 10
export const RESTART_CONCURRENCY = 3
const RESTART_FIRST_DELAY_MS = 5_000
const RESTART_MAX_DELAY_MS = 60_000

export const RESTART_PENDING_MESSAGE = "O Opex reiniciou; reconectando automaticamente…"
export const RESTART_EXHAUSTED_MESSAGE = "O Opex reiniciou e não conseguiu se reconectar ao agente: o OpenCode não respondeu. O agente pode continuar trabalhando; use Reconectar para voltar a acompanhá-lo."
export const RESTART_REDO_FAILED_MESSAGE = "O Opex reiniciou de novo durante esta rodada, que já tinha sido refeita uma vez. Use Tentar novamente."
export const RESTART_DISABLED_MESSAGE = "O Opex reiniciou e a central desta mesa está desativada. Ative a central e use Reconectar."

/** Espera (ms) depois da tentativa `attempt` (1-based): 5, 10, 20 e 40 s, depois 60 s. */
export const restartDelayMs = (attempt: number): number => Math.min(RESTART_FIRST_DELAY_MS * 2 ** Math.max(0, attempt - 1), RESTART_MAX_DELAY_MS)

const time = (value: Date | string | null | undefined): number => (value ? new Date(value).getTime() : 0)

/** O batimento conta a partir do mais recente entre ele e o início do turno: um batimento antigo não derruba um turno novo. */
export const isRunFresh = (run: { heartbeatAt?: Date | string | null; turnStartedAt?: Date | string | null }, now = Date.now()): boolean => now - Math.max(time(run.heartbeatAt), time(run.turnStartedAt)) < RUN_HEARTBEAT_FRESH_MS

/** O usuário pediu para parar este turno. Reconectar à mão depois do Parar desfaz o pedido. */
export function isStoppedByUser(run: { stopRequestedAt?: Date | string | null; reconnect?: { outcome?: string; at: Date | string } | null }): boolean {
    if (!run.stopRequestedAt) return false
    const attached = run.reconnect && (run.reconnect.outcome === "attached" || run.reconnect.outcome === "recovered")
    return !(attached && time(run.reconnect!.at) > time(run.stopRequestedAt))
}

/** O usuário pediu para parar depois de a execução entrar na espera da retomada. */
export const isStoppedSince = (run: { stopRequestedAt?: Date | string | null }, since: Date | string): boolean => time(run.stopRequestedAt) > time(since)

export interface LostRunInput {
    runOwner?: { id: string; preview: boolean } | null
    heartbeatAt?: Date | string | null
    turnStartedAt?: Date | string | null
    stopRequestedAt?: Date | string | null
    reconnect?: { outcome?: string; at: Date | string } | null
    deletionRequestedAt?: Date | string | null
    pendingTurn?: unknown
}

/** Processo que está olhando o registro. */
export interface RunObserver {
    id: string
    preview: boolean
}

/**
 * Turno acompanhado por OUTRO processo vivo no mesmo banco: a produção olhando uma prévia do Opex, ou a prévia olhando a
 * produção. Dois processos de produção não convivem: o dono anterior já saiu, mesmo com batimento recente.
 */
export function isAliveElsewhere(run: LostRunInput, self: RunObserver, now = Date.now()): boolean {
    if (run.runOwner?.id === self.id) return false
    return (self.preview || Boolean(run.runOwner?.preview)) && isRunFresh(run, now)
}

/**
 * O que fazer com um registro `running` sem turno vivo neste processo:
 * - `alive`: acompanhado por outro processo — não mexer;
 * - `foreign`: a prévia olhando um turno alheio parado — só mostra como interrompido, sem gravar;
 * - `restart`: caiu com o reinício do Opex — interrompe e marca para a retomada automática;
 * - `lost`: perdido por outro motivo (o próprio processo, Parar, exclusão, espera de vaga) — só interrompe.
 */
export function classifyLostRun(run: LostRunInput, self: RunObserver, now = Date.now()): "alive" | "foreign" | "restart" | "lost" {
    if (run.runOwner?.id === self.id) return "lost"
    if (isAliveElsewhere(run, self, now)) return "alive"
    if (self.preview) return "foreign"
    if (run.deletionRequestedAt || run.pendingTurn || isStoppedByUser(run)) return "lost"
    return "restart"
}

/** Desfecho de uma tentativa da retomada. */
export type RestartOutcome =
    /** O acompanhamento voltou (agente trabalhando ou já terminado) ou a rodada foi refeita. */
    | "resumed"
    /** Outro acompanhamento assumiu, ou a marca não vale mais. */
    | "superseded"
    /** Resposta definitiva: não há o que retomar (o motivo fica na mesa). */
    | "nothing"
    /** OpenCode indisponível ou erro transitório: tenta de novo. */
    | "transient"

export const isFinalOutcome = (outcome: RestartOutcome): boolean => outcome !== "transient"
