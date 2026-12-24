import type { Client } from "ssh2"
import { DomainError } from "@/lib/api/route"
import { runDetached } from "@/features/local-docker/server/detached"
import { builderDebug, HOST_OUTPUT_MAX, lastLine, type HostResult, type HostRunner, type HostRunOptions } from "@/features/local-docker/server/shell"
import { SSH_IDLE_MS, SSH_MAX_CHANNELS } from "../constants"
import { serverMismatchReason } from "../server-view"
import { connectSsh, execOnClient, HostConnectionLostError, HostKeyMismatchError, type SshCredentials } from "./ssh-client"

/**
 * Executor dos comandos dos ambientes por SSH direto (OPE-241), com a mesma interface `HostRunner` do shell
 * do OpenCode que ele substitui: timeout, saída limitada, saída ao vivo, modo destacado (`runDetached`, os
 * mesmos jobs em `$HOME/.cache/opex/jobs`) e nova tentativa quando a conexão cai numa leitura.
 *
 * Uma conexão por servidor, reaproveitada, com até `SSH_MAX_CHANNELS` canais ao mesmo tempo (o resto espera
 * na fila); fecha depois de `SSH_IDLE_MS` ociosa e é refeita quando o servidor é salvo de novo (`version`).
 */

export interface SshTarget {
    id: string
    /** Muda a cada gravação do servidor (a conexão antiga é descartada). */
    version: string
    creds: SshCredentials
    /** Impressão digital confiada (sem ela, quem carrega o alvo já recusa). */
    fingerprint: string
    /** Chamado quando a chave do host não é a confiada (grava o aviso no servidor). */
    onMismatch?: (fingerprint: string) => Promise<void>
}

export type SshTargetLoader = () => Promise<SshTarget>

interface Pool {
    version: string | null
    client: Client | null
    connecting: Promise<Client> | null
    active: number
    waiting: (() => void)[]
    idle: ReturnType<typeof setTimeout> | null
    /** Configuração antiga (o servidor foi salvo de novo): fecha quando o último comando em curso terminar. */
    retired: boolean
}

const POOLS_KEY = Symbol.for("opex.environments.ssh-pools")
const poolStore = globalThis as unknown as Record<symbol, Map<string, Pool> | undefined>
const pools = () => (poolStore[POOLS_KEY] ??= new Map())

/** Uma conexão por servidor E versão salva: um job destacado preso à versão antiga segue no destino em que começou. */
const poolKey = (target: Pick<SshTarget, "id" | "version">) => `${target.id}\u0000${target.version}`

function poolOf(target: SshTarget): Pool {
    const key = poolKey(target)
    let pool = pools().get(key)
    if (!pool) {
        pool = { version: null, client: null, connecting: null, active: 0, waiting: [], idle: null, retired: false }
        pools().set(key, pool)
    }
    return pool
}

function closeClient(pool: Pool): void {
    const client = pool.client
    pool.client = null
    pool.version = null
    client?.end()
}

/**
 * Descarta as conexões de um servidor (salvo de novo, removido): as ociosas fecham na hora; as que têm comandos em curso
 * (ex.: a consulta de um job destacado) terminam o que estão fazendo e fecham em seguida.
 */
export function invalidateSshConnection(id: string): void {
    for (const [key, pool] of pools()) {
        if (!key.startsWith(`${id}\u0000`)) continue
        if (pool.idle) clearTimeout(pool.idle)
        pool.idle = null
        if (pool.active === 0) {
            closeClient(pool)
            pools().delete(key)
        } else pool.retired = true
    }
}

/** Fecha todas as conexões (testes). */
export function closeAllSshConnections(): void {
    for (const pool of pools().values()) {
        if (pool.idle) clearTimeout(pool.idle)
        closeClient(pool)
    }
    pools().clear()
}

async function acquire(pool: Pool): Promise<void> {
    if (pool.idle) {
        clearTimeout(pool.idle)
        pool.idle = null
    }
    while (pool.active >= SSH_MAX_CHANNELS) await new Promise<void>((resolve) => pool.waiting.push(resolve))
    pool.active++
}

function release(pool: Pool, key: string): void {
    pool.active--
    const next = pool.waiting.shift()
    if (next) return next()
    if (pool.active === 0 && pool.retired) {
        closeClient(pool)
        if (pools().get(key) === pool) pools().delete(key)
        return
    }
    if (pool.active === 0 && pool.client) {
        pool.idle = setTimeout(() => closeClient(pool), SSH_IDLE_MS)
        pool.idle.unref?.()
    }
}

async function clientFor(pool: Pool, target: SshTarget): Promise<Client> {
    if (pool.version !== target.version) closeClient(pool)
    if (pool.client) return pool.client
    if (pool.connecting) return pool.connecting
    pool.connecting = connectSsh(target.creds, target.fingerprint)
        .then((client) => {
            pool.client = client
            pool.version = target.version
            client.on("error", () => undefined)
            client.on("close", () => {
                if (pool.client === client) {
                    pool.client = null
                    pool.version = null
                }
            })
            return client
        })
        .catch(async (error: unknown) => {
            if (error instanceof HostKeyMismatchError) {
                await target.onMismatch?.(error.fingerprint).catch(() => undefined)
                throw new DomainError(409, serverMismatchReason(error.fingerprint), "ENV_SERVER_HOST_KEY_MISMATCH")
            }
            throw error
        })
        .finally(() => {
            pool.connecting = null
        })
    return pool.connecting
}

const clip = (text: string, max = 600) => (text.length > max ? `${text.slice(0, max)}…` : text)

export interface WrappedCommand {
    /** Linha curta que o sshd executa (cabe em qualquer limite de argumento). */
    command: string
    /** O script inteiro, pela entrada padrão. */
    stdin: string
}

/**
 * Comando que o host roda: o script vai pela entrada padrão para um arquivo temporário (sem o limite de 128 KiB de um
 * único argumento do Linux, que um compose gerenciado em base64 passaria) e roda em bash (a semântica que os comandos
 * esperam) sob `timeout`, que mata o processo no host. O arquivo sai no fim, inclusive quando o canal cai.
 */
export function wrapCommand(command: string, timeoutMs: number, secretEnv: Record<string, string> = {}): WrappedCommand {
    const seconds = Math.max(1, Math.ceil(timeoutMs / 1000))
    const secrets = Object.entries(secretEnv)
    for (const [key, value] of secrets) {
        if (!/^[A-Z_][A-Z0-9_]{0,63}$/.test(key)) throw new Error(`Nome de variável secreta inválido: ${key}`)
        if (/[\r\n]/.test(value)) throw new Error(`A variável secreta ${key} não pode ter quebra de linha`)
    }
    // As secretas vêm antes do script, uma por linha, direto para variáveis exportadas (nunca no arquivo nem no comando).
    const reads = secrets.map(([key]) => `IFS= read -r ${key} || exit 125; export ${key}`)
    const line = [
        'f=$(mktemp "${TMPDIR:-/tmp}/opex-cmd.XXXXXX") || exit 125',
        `trap 'rm -f "$f"' EXIT`,
        "trap 'exit 129' HUP",
        "trap 'exit 143' TERM",
        ...reads,
        'cat > "$f" || exit 125',
        `timeout -k 5 ${seconds} bash "$f" < /dev/null`,
    ].join("; ")
    return { command: line, stdin: `${secrets.map(([, value]) => `${value}\n`).join("")}${command}` }
}

type Debug = Pick<typeof builderDebug, "request" | "response" | "warn" | "error">

async function runOnce(load: SshTargetLoader, debug: Debug, command: string, timeoutMs: number, options: HostRunOptions): Promise<HostResult> {
    const target = await load()
    const shown = options.redactedAs ?? clip(command)
    const who = `${target.creds.username}@${target.creds.host}`
    if (!options.quiet) debug.request(`ssh ${who} $ ${shown}`)
    const key = poolKey(target)
    const pool = poolOf(target)
    await acquire(pool)
    try {
        let client: Client
        try {
            client = await clientFor(pool, target)
        } catch (error) {
            if (!options.quiet) debug.warn(`ssh ${who}: ${error instanceof Error ? error.message : String(error)}`)
            throw error
        }
        // O sinal é lido depois do último `await`: daqui até o envio não há outra espera em que o Parar possa entrar.
        if ((options.canSend && !(await options.canSend())) || options.skipIfAborted?.aborted) return { exitCode: null, output: "", notSent: true }
        const wrapped = wrapCommand(command, timeoutMs, options.secretEnv)
        const result = await execOnClient(client, wrapped.command, { deadlineMs: timeoutMs + 10_000, maxOutput: options.maxOutput ?? HOST_OUTPUT_MAX, onOutput: options.onOutput, signal: options.signal, stdin: wrapped.stdin })
        const host: HostResult = { exitCode: result.exitCode, output: result.output, ...(result.truncated ? { truncated: true } : {}) }
        if (!options.quiet) {
            const line = `exit ${host.exitCode ?? "?"}${host.output ? ` — ${clip(lastLine(host.output), 300)}` : ""}`
            if (host.exitCode === 0) debug.response(line)
            else debug.warn(line)
        }
        return host
    } finally {
        release(pool, key)
    }
}

/**
 * Executor SSH do servidor que `load` devolve (o alvo é relido a cada comando; a conexão, reaproveitada). Um job
 * destacado fica preso ao alvo em que começou: iniciar, consultar, cancelar e limpar vão sempre ao mesmo destino
 * (host, usuário e `$HOME`), mesmo que o servidor seja salvo com outra configuração no meio do job.
 */
export function createSshRunner(load: SshTargetLoader, debug: Debug = builderDebug): HostRunner {
    const run: HostRunner = async (command, timeoutMs = 30_000, options = {}) => {
        if (options.detached && options.secretEnv && Object.keys(options.secretEnv).length) throw new Error("Variáveis secretas não podem ir num comando destacado (o job grava o script em disco)")
        if (options.detached) {
            const { onOutput, signal, redactedAs, jobId, pollMs, follow, beforeStart, maybeStarted, onFollowing, keep } = options
            const pinned = await load()
            const pinnedRun = createSshRunner(async () => pinned, debug)
            const short: HostRunner = (cmd, timeout, inner) => pinnedRun(cmd, timeout, { ...inner, detached: false })
            const result = await runDetached(short, command, { id: jobId, timeoutMs, onOutput, signal, redactedAs, pollMs, follow, beforeStart, maybeStarted, onFollowing, keep })
            const line = `exit ${result.exitCode ?? "?"}${result.output ? ` — ${clip(lastLine(result.output), 300)}` : ""}`
            if (result.exitCode === 0) debug.response(line)
            else debug.warn(line)
            return result
        }
        if (options.retryOnLost) {
            try {
                return await runOnce(load, debug, command, timeoutMs, options)
            } catch (error) {
                if (!(error instanceof HostConnectionLostError)) throw error
                const again = await runOnce(load, debug, command, timeoutMs, options)
                // A primeira chamada pode ter chegado ao host: a repetição não pode responder que nada foi enviado.
                return options.canSend || options.skipIfAborted ? { ...again, notSent: false, resent: true } : again
            }
        }
        return runOnce(load, debug, command, timeoutMs, options)
    }
    return run
}
