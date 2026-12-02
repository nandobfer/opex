import type { Client } from "ssh2"
import { DomainError } from "@/lib/api/route"
import { quote } from "@/features/local-docker/commands"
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
}

const POOLS_KEY = Symbol.for("opex.environments.ssh-pools")
const poolStore = globalThis as unknown as Record<symbol, Map<string, Pool> | undefined>
const pools = () => (poolStore[POOLS_KEY] ??= new Map())

function poolOf(id: string): Pool {
    let pool = pools().get(id)
    if (!pool) {
        pool = { version: null, client: null, connecting: null, active: 0, waiting: [], idle: null }
        pools().set(id, pool)
    }
    return pool
}

function closeClient(pool: Pool): void {
    const client = pool.client
    pool.client = null
    pool.version = null
    client?.end()
}

/** Descarta a conexão de um servidor (salvo de novo, removido). */
export function invalidateSshConnection(id: string): void {
    const pool = pools().get(id)
    if (!pool) return
    if (pool.idle) clearTimeout(pool.idle)
    closeClient(pool)
    if (pool.active === 0) pools().delete(id)
}

/** Fecha todas as conexões (testes). */
export function closeAllSshConnections(): void {
    for (const id of [...pools().keys()]) invalidateSshConnection(id)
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

function release(pool: Pool): void {
    pool.active--
    const next = pool.waiting.shift()
    if (next) return next()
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

/** Comando que o host roda: bash (a semântica que os comandos esperam) sob `timeout`, que mata o processo no host. */
export function wrapCommand(command: string, timeoutMs: number): string {
    const seconds = Math.max(1, Math.ceil(timeoutMs / 1000))
    return `timeout -k 5 ${seconds} bash -c ${quote(command)}`
}

type Debug = Pick<typeof builderDebug, "request" | "response" | "warn" | "error">

async function runOnce(load: SshTargetLoader, debug: Debug, command: string, timeoutMs: number, options: HostRunOptions): Promise<HostResult> {
    const target = await load()
    const shown = options.redactedAs ?? clip(command)
    const who = `${target.creds.username}@${target.creds.host}`
    if (!options.quiet) debug.request(`ssh ${who} $ ${shown}`)
    const pool = poolOf(target.id)
    await acquire(pool)
    try {
        let client: Client
        try {
            client = await clientFor(pool, target)
        } catch (error) {
            if (!options.quiet) debug.warn(`ssh ${who}: ${error instanceof Error ? error.message : String(error)}`)
            throw error
        }
        const result = await execOnClient(client, wrapCommand(command, timeoutMs), { deadlineMs: timeoutMs + 10_000, maxOutput: options.maxOutput ?? HOST_OUTPUT_MAX, onOutput: options.onOutput, signal: options.signal })
        const host: HostResult = { exitCode: result.exitCode, output: result.output, ...(result.truncated ? { truncated: true } : {}) }
        if (!options.quiet) {
            const line = `exit ${host.exitCode ?? "?"}${host.output ? ` — ${clip(lastLine(host.output), 300)}` : ""}`
            if (host.exitCode === 0) debug.response(line)
            else debug.warn(line)
        }
        return host
    } finally {
        release(pool)
    }
}

/** Executor SSH do servidor que `load` devolve (o alvo é relido a cada comando; a conexão, reaproveitada). */
export function createSshRunner(load: SshTargetLoader, debug: Debug = builderDebug): HostRunner {
    const run: HostRunner = async (command, timeoutMs = 30_000, options = {}) => {
        if (options.detached) {
            const { onOutput, signal, redactedAs, jobId, pollMs } = options
            const short: HostRunner = (cmd, timeout, inner) => run(cmd, timeout, { ...inner, detached: false })
            const result = await runDetached(short, command, { id: jobId, timeoutMs, onOutput, signal, redactedAs, pollMs })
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
                return runOnce(load, debug, command, timeoutMs, options)
            }
        }
        return runOnce(load, debug, command, timeoutMs, options)
    }
    return run
}
