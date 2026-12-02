import { StringDecoder } from "node:string_decoder"
import { Client, type ClientChannel, type ConnectConfig } from "ssh2"
import { DomainError } from "@/lib/api/route"
import { classifySshError } from "@/lib/ssh/errors"
import { fingerprintOf } from "@/lib/ssh/fingerprint"
import type { ServerAuthKind } from "../server-schemas"

/**
 * SSH direto do servidor do app até o servidor dos ambientes (OPE-241): conectar conferindo a impressão
 * digital do host, ler a impressão sem autenticar e executar um comando num canal. Os segredos chegam
 * decifrados só em memória e nunca vão para log nem para as mensagens de erro.
 */

export interface SshCredentials {
    host: string
    port: number
    username: string
    auth: ServerAuthKind
    password?: string | null
    privateKey?: string | null
    passphrase?: string | null
}

/** A chave do host não é a confiada. */
export class HostKeyMismatchError extends Error {
    constructor(public readonly fingerprint: string) {
        super(`A identidade do servidor mudou (${fingerprint})`)
        this.name = "HostKeyMismatchError"
    }
}

/** A conexão caiu no meio de um comando (o comando pode ter rodado ou não). */
export class HostConnectionLostError extends Error {
    constructor() {
        super("A conexão SSH com o servidor caiu no meio do comando; tente de novo")
        this.name = "HostConnectionLostError"
    }
}

const READY_TIMEOUT_MS = 15_000

function connectConfig(creds: SshCredentials, hostVerifier: (key: Buffer) => boolean, readyTimeout: number): ConnectConfig {
    return {
        host: creds.host,
        port: creds.port,
        username: creds.username,
        readyTimeout,
        keepaliveInterval: 15_000,
        keepaliveCountMax: 3,
        hostVerifier,
        ...(creds.auth === "key" ? { privateKey: creds.privateKey ?? undefined, passphrase: creds.passphrase || undefined } : { password: creds.password ?? undefined, tryKeyboard: false }),
    }
}

const sshError = (error: unknown, creds: SshCredentials) => {
    const problem = classifySshError(error, { host: creds.host, port: creds.port, username: creds.username, auth: creds.auth })
    return new DomainError(502, problem.message, problem.code)
}

/**
 * Conecta e autentica. `expected` é a impressão digital confiada: diferente → `HostKeyMismatchError`. Sem
 * impressão confiada a conexão não é tentada (quem chama confere antes).
 */
export function connectSsh(creds: SshCredentials, expected: string, options: { readyTimeout?: number } = {}): Promise<Client> {
    return new Promise<Client>((resolve, reject) => {
        const client = new Client()
        let mismatch: string | null = null
        let settled = false
        const settle = (fn: () => void) => {
            if (settled) return
            settled = true
            fn()
        }
        client.on("ready", () => settle(() => resolve(client)))
        client.on("error", (error) =>
            settle(() => {
                client.end()
                reject(mismatch ? new HostKeyMismatchError(mismatch) : sshError(error, creds))
            }),
        )
        client.on("close", () => settle(() => reject(mismatch ? new HostKeyMismatchError(mismatch) : new DomainError(502, `A conexão SSH com ${creds.host}:${creds.port} foi encerrada antes de autenticar`, "SSH_FAILED"))))
        const verify = (key: Buffer) => {
            const seen = fingerprintOf(key)
            if (seen === expected) return true
            mismatch = seen
            return false
        }
        try {
            client.connect(connectConfig(creds, verify, options.readyTimeout ?? READY_TIMEOUT_MS))
        } catch (error) {
            // O ssh2 lança na hora quando não consegue ler a chave (mal formatada ou passphrase errada).
            settle(() => reject(sshError(error, creds)))
        }
    })
}

/** Impressão digital da chave do host, sem autenticar (para o dono confiar). */
export function probeHostFingerprint(host: string, port: number, username = "probe"): Promise<string> {
    return new Promise<string>((resolve, reject) => {
        const client = new Client()
        let captured: string | null = null
        const timer = setTimeout(() => {
            client.end()
            finish()
        }, 10_000)
        let done = false
        const finish = (error?: unknown) => {
            if (done) return
            done = true
            clearTimeout(timer)
            if (captured) resolve(captured)
            else reject(sshError(error ?? Object.assign(new Error("Timed out while waiting for handshake"), { level: "client-timeout" }), { host, port, username, auth: "key" }))
        }
        client.on("error", (error) => finish(error))
        client.on("close", () => finish())
        try {
            client.connect({
                host,
                port,
                username,
                readyTimeout: 10_000,
                hostVerifier: (key: Buffer) => {
                    captured = fingerprintOf(key)
                    return false
                },
            })
        } catch (error) {
            finish(error)
        }
    })
}

export interface ExecResult {
    exitCode: number | null
    output: string
    truncated?: boolean
    /** O prazo do cliente estourou (o canal foi fechado). */
    timedOut?: boolean
}

export interface ExecOptions {
    /** Prazo do lado do cliente: estourou, o canal fecha e o resultado vem com `exitCode: null`. */
    deadlineMs: number
    maxOutput: number
    onOutput?: (chunk: string) => void
    signal?: AbortSignal
    /** Enviado pela entrada padrão do comando (o canal recebe EOF depois). */
    stdin?: string
}

/**
 * Roda um comando num canal da conexão e espera o fim (stdout e stderr juntos, na ordem em que chegam, cada um com
 * o próprio decodificador UTF-8 incremental: um caractere dividido entre dois pacotes não se corrompe).
 */
export function execOnClient(client: Client, command: string, options: ExecOptions): Promise<ExecResult> {
    return new Promise<ExecResult>((resolve, reject) => {
        let output = ""
        let truncated = false
        let exitCode: number | null = null
        let stream: ClientChannel | null = null
        let settled = false
        const cleanup = () => {
            clearTimeout(timer)
            client.removeListener("close", onLost)
            options.signal?.removeEventListener("abort", onAbort)
        }
        const finish = (fn: () => void) => {
            if (settled) return
            settled = true
            cleanup()
            fn()
        }
        const onLost = () => finish(() => reject(new HostConnectionLostError()))
        const closeStream = () => {
            try {
                stream?.signal("KILL")
            } catch {
                // O OpenSSH antigo não aceita sinais: fechar o canal basta.
            }
            stream?.close()
        }
        const onAbort = () => {
            closeStream()
            finish(() => resolve({ exitCode: null, output: output.trim(), ...(truncated ? { truncated: true } : {}) }))
        }
        const timer = setTimeout(() => {
            closeStream()
            finish(() => resolve({ exitCode: null, output: output.trim(), timedOut: true, ...(truncated ? { truncated: true } : {}) }))
        }, options.deadlineMs)
        client.once("close", onLost)
        if (options.signal?.aborted) return onAbort()
        options.signal?.addEventListener("abort", onAbort, { once: true })
        client.exec(command, (error, channel) => {
            if (error) return finish(() => reject(new HostConnectionLostError()))
            // O prazo ou o cancelamento chegaram antes do canal: ele é encerrado na hora, sem ouvir a saída.
            if (settled) {
                try {
                    channel.signal("KILL")
                } catch {
                    // Sem suporte a sinais: fechar basta.
                }
                channel.close()
                return
            }
            stream = channel
            const append = (text: string) => {
                if (!text) return
                options.onOutput?.(text)
                if (truncated) return
                output += text
                if (output.length > options.maxOutput) {
                    output = output.slice(0, options.maxOutput)
                    truncated = true
                }
            }
            const stdout = new StringDecoder("utf8")
            const stderr = new StringDecoder("utf8")
            channel.on("data", (chunk: Buffer) => append(stdout.write(chunk)))
            channel.stderr.on("data", (chunk: Buffer) => append(stderr.write(chunk)))
            channel.on("exit", (code: number | null) => {
                exitCode = typeof code === "number" ? code : null
            })
            channel.on("close", (code?: number | null) => {
                if (settled) return
                append(stdout.end())
                append(stderr.end())
                const final = exitCode ?? (typeof code === "number" ? code : null)
                finish(() => resolve({ exitCode: final, output: output.trim(), ...(truncated ? { truncated: true } : {}) }))
            })
            if (options.stdin !== undefined) channel.end(options.stdin)
        })
    })
}
