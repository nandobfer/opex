import { randomBytes } from "node:crypto"
import { detachedCancelCommand, detachedCleanupCommand, detachedPollCommand, detachedStartCommand, parseDetachedPoll } from "../detached-commands"
import type { HostResult, HostRunner } from "./shell"

/**
 * Executor desacoplado: roda o comando longo em segundo plano no host e acompanha por consultas
 * curtas (cada uma num shell próprio do OpenCode). Se o OpenCode descartar um shell de consulta
 * ("Shell command not found"), a consulta é só repetida — o processo de verdade segue vivo.
 */

export interface DetachedOptions {
    /** Id do job (pasta no host); padrão: aleatório. */
    id?: string
    timeoutMs: number
    onOutput?: (chunk: string) => void
    signal?: AbortSignal
    /** Texto do debug no lugar do comando. */
    redactedAs?: string
    /** Intervalo entre as consultas. */
    pollMs?: number
    /** Só acompanha o job `id`, que já foi iniciado: nunca inicia o comando. Sem a pasta dele no host, o fim é desconhecido. */
    follow?: boolean
    /** Chamado antes de cada chamada que pode iniciar o comando (inclusive a repetição, com o canal pronto); se falhar (ou abortar o `signal`), ela não sai. */
    beforeStart?: () => Promise<void>
    /** Um envio anterior deste `id` pode ter chegado ao host: uma recusa deste início não prova que o comando não roda. */
    maybeStarted?: boolean
    /** O host confirmou o job: respondeu que o início ocorreu ou, no `follow`, respondeu à primeira consulta. */
    onFollowing?: () => void
    /** Mantém a pasta do job no fim: quem chamou a apaga (`detachedCleanupCommand`) depois de gravar o resultado. */
    keep?: boolean
}

/** Saída guardada no resultado (o fim, que é onde ficam os erros). */
const OUTPUT_MAX = 1_000_000
/** Consultas seguidas que falham antes de desistir (o host sumiu de vez). */
const MAX_POLL_FAILURES = 40
/** O mesmo limite ao reencontrar um job, enquanto o host ainda não respondeu nenhuma vez. */
const MAX_FOLLOW_FAILURES = 3
/** Folga além do timeout do comando (o `timeout` do host encerra antes). */
const DEADLINE_GRACE_MS = 30_000
/** Depois de cancelar, espera o job fechar no máximo isto (o cancelamento grava o `exit`). */
const CANCEL_GRACE_MS = 15_000

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export const newJobId = (prefix = "job") => `${prefix}-${Date.now().toString(36)}-${randomBytes(4).toString("hex")}`

/** `run` é o executor curto (um shell do OpenCode por chamada). */
export async function runDetached(run: HostRunner, command: string, options: DetachedOptions): Promise<HostResult> {
    const id = options.id ?? newJobId()
    const pollMs = options.pollMs ?? 1_500
    const aborted = () => options.signal?.aborted === true
    let confirmed = false
    const confirm = () => {
        if (!confirmed) options.onFollowing?.()
        confirmed = true
    }
    /** O início pode ter chegado ao host. */
    let sent = options.maybeStarted === true
    const canSend = async () => {
        await options.beforeStart?.()
        return !aborted()
    }
    if (!options.follow) {
        // Cancelado antes do envio: nada é iniciado. O laço abaixo ainda cancela um job do mesmo id que outra chamada tenha iniciado.
        if (await canSend()) {
            const started = await run(detachedStartCommand(id, command, options.timeoutMs / 1000), 30_000, { redactedAs: `[job ${id}] ${options.redactedAs ?? command}`, retryOnLost: true, canSend, skipIfAborted: options.signal }).catch((error: unknown): HostResult => {
                if (!aborted()) throw error
                return { exitCode: null, output: "" }
            })
            sent ||= !started.notSent
            if (started.exitCode === 0 && started.output.includes("started")) confirm()
            else if (!started.notSent) {
                // Recusa do host (código de saída) = não iniciou, salvo se um envio anterior pode ter chegado; sem código (o canal venceu sem resposta) ou sem a confirmação com
                // código 0, o job pode ter iniciado: o fim fica desconhecido (cancelado, o laço abaixo o encerra no host).
                const unknown = started.exitCode === null || started.exitCode === 0 || started.resent === true || options.maybeStarted === true
                if (!unknown || !aborted()) return { exitCode: started.exitCode ?? 1, output: started.output || "Não foi possível iniciar o comando em segundo plano no host", ...(unknown ? { outcomeUnknown: true } : {}) }
            }
        }
    }
    const decoder = new TextDecoder("utf-8")
    let offset = 0
    let output = ""
    let failures = 0
    let answered = false
    let cancelledAt: number | null = null
    const deadline = Date.now() + options.timeoutMs + DEADLINE_GRACE_MS
    const cancel = async () => {
        if (cancelledAt !== null) return
        cancelledAt = Date.now()
        await run(detachedCancelCommand(id, { closeUnstarted: !options.follow && !confirmed }), 30_000, { quiet: true, retryOnLost: true }).catch(() => undefined)
    }
    const emit = (text: string) => {
        if (!text) return
        output = (output + text).slice(-OUTPUT_MAX)
        options.onOutput?.(text)
    }
    try {
        for (;;) {
            if (aborted()) await cancel()
            if (Date.now() > deadline || (cancelledAt !== null && Date.now() > cancelledAt + CANCEL_GRACE_MS)) {
                await cancel()
                emit(decoder.decode())
                return { exitCode: null, output: output.trim(), outcomeUnknown: true }
            }
            let poll
            try {
                const { output: answer } = await run(detachedPollCommand(id, offset), 30_000, { quiet: true, retryOnLost: true })
                poll = parseDetachedPoll(answer)
                if (!answered && !poll.missing && !answer.includes("exit=")) throw new Error("O host não respondeu à consulta do comando")
                failures = 0
                if (options.follow || !poll.missing) confirm()
                answered = true
            } catch (error) {
                // Shell descartado pelo OpenCode (ou falha passageira do host): só repete a consulta.
                if (++failures >= (options.follow && !answered ? MAX_FOLLOW_FAILURES : MAX_POLL_FAILURES)) throw error
                await sleep(pollMs)
                continue
            }
            if (poll.missing) {
                emit(decoder.decode())
                // Nada foi enviado aqui e o host não conhece o job: ele nunca rodou.
                if (!options.follow && !sent) return { exitCode: null, output: "" }
                return { exitCode: null, output: `${output}\nO comando sumiu do host (pasta do job apagada ou host reiniciado)`.trim(), outcomeUnknown: true }
            }
            if (poll.chunk.length) {
                offset += poll.chunk.length
                emit(decoder.decode(poll.chunk, { stream: true }))
            }
            if (poll.exitCode !== null && offset >= poll.size) {
                emit(decoder.decode())
                return { exitCode: poll.exitCode, output: output.trim() }
            }
            // Ainda há saída para ler: consulta logo em seguida.
            if (poll.chunk.length === 0 || offset >= poll.size) await sleep(pollMs)
        }
    } finally {
        if (!options.keep) await run(detachedCleanupCommand(id), 30_000, { quiet: true, retryOnLost: true }).catch(() => undefined)
    }
}
