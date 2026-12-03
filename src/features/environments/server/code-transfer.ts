import type { Readable, Writable } from "node:stream"
import type { Client } from "ssh2"
import { connectSsh } from "./ssh-client"
import type { SshTarget } from "./ssh-runner"

/**
 * Transferência do código pelo Opex (OPE-242, modo "Transferir o código pelo Opex"): o `git archive` roda no Servidor do
 * Opex e o `tar -x` no servidor remoto; os bytes passam pelo processo do Opex, de um canal SSH para o outro, com controle
 * de fluxo (`pipe`), contagem e progresso. Os comandos não passam pelo arquivo temporário do executor (são curtos e
 * vêm de `commands.ts`).
 */

/** Um canal aberto: a saída padrão (lida), a entrada padrão (escrita), o erro e o código de saída. */
export interface StreamChannel {
    stdout: Readable
    stdin: Writable
    stderr: Readable
    /** Resolve com o código de saída (`null` = sem código: o canal caiu). */
    exit: Promise<number | null>
    close(): void
}

/** Abre um canal para um comando numa ponta (um servidor). */
export interface StreamEndpoint {
    label: string
    open(command: string): Promise<StreamChannel>
}

export interface StreamOptions {
    /** Bytes transferidos até agora (chamado a cada pedaço). */
    onProgress?: (bytes: number) => void
    signal?: AbortSignal
    timeoutMs?: number
}

export class TransferError extends Error {
    constructor(message: string) {
        super(message)
        this.name = "TransferError"
    }
}

const tail = (text: string) =>
    text
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .at(-1)
        ?.slice(0, 300) ?? ""

function collect(stream: Readable): () => string {
    let text = ""
    stream.on("data", (chunk: Buffer | string) => {
        text = (text + chunk.toString()).slice(-4_000)
    })
    return () => text
}

/**
 * Liga a saída de `sourceCmd` (na origem) à entrada de `destCmd` (no destino) e espera os dois terminarem. Falha com a
 * última linha do erro da ponta que falhou; cancelar ou estourar o prazo fecha os dois canais.
 */
export async function streamBetween(source: StreamEndpoint, sourceCmd: string, dest: StreamEndpoint, destCmd: string, options: StreamOptions = {}): Promise<{ bytes: number }> {
    if (options.signal?.aborted) throw new TransferError("Transferência cancelada")
    const to = await dest.open(destCmd)
    let from: StreamChannel
    try {
        from = await source.open(sourceCmd)
    } catch (error) {
        to.close()
        throw error
    }
    const sourceErr = collect(from.stderr)
    const destErr = collect(to.stderr)
    collect(to.stdout)
    let bytes = 0
    let stopped: string | null = null
    const stop = (reason: string) => {
        if (stopped) return
        stopped = reason
        from.close()
        to.close()
    }
    const onAbort = () => stop("Transferência cancelada")
    options.signal?.addEventListener("abort", onAbort, { once: true })
    const timer = options.timeoutMs ? setTimeout(() => stop("A transferência do código passou do prazo"), options.timeoutMs) : null
    timer?.unref?.()
    from.stdout.on("data", (chunk: Buffer) => {
        bytes += chunk.length
        options.onProgress?.(bytes)
    })
    // Controle de fluxo: a origem pausa quando o destino não dá conta.
    from.stdout.pipe(to.stdin)
    to.stdin.on("error", () => stop("O servidor de destino fechou a entrada no meio da transferência"))
    try {
        const [sourceCode, destCode] = await Promise.all([
            from.exit.then((code) => {
                // A origem falhou: o destino não pode ficar esperando o resto.
                if (code !== 0) to.close()
                return code
            }),
            to.exit,
        ])
        if (stopped) throw new TransferError(stopped)
        if (sourceCode !== 0) throw new TransferError(`${source.label} falhou ao gerar o código (código ${sourceCode ?? "?"})${tail(sourceErr()) ? `: ${tail(sourceErr())}` : ""}`)
        if (destCode !== 0) throw new TransferError(`${dest.label} falhou ao receber o código (código ${destCode ?? "?"})${tail(destErr()) ? `: ${tail(destErr())}` : ""}`)
        return { bytes }
    } finally {
        if (timer) clearTimeout(timer)
        options.signal?.removeEventListener("abort", onAbort)
        from.close()
        to.close()
    }
}

/** Ponta SSH: uma conexão própria (fora do pool dos comandos), fechada com o canal. */
export function sshEndpoint(label: string, target: Pick<SshTarget, "creds" | "fingerprint">): StreamEndpoint {
    return {
        label,
        open: async (command) => {
            const client: Client = await connectSsh(target.creds, target.fingerprint)
            return new Promise<StreamChannel>((resolve, reject) => {
                client.exec(command, (error, channel) => {
                    if (error) {
                        client.end()
                        reject(error)
                        return
                    }
                    const exit = new Promise<number | null>((done) => {
                        let code: number | null = null
                        channel.on("exit", (value: number | null) => {
                            code = typeof value === "number" ? value : null
                        })
                        channel.on("close", () => done(code))
                        client.on("close", () => done(code))
                    })
                    resolve({
                        stdout: channel,
                        stdin: channel,
                        stderr: channel.stderr,
                        exit,
                        close: () => {
                            channel.close()
                            client.end()
                        },
                    })
                })
            })
        },
    }
}

/** Prazo da transferência do código de uma ref. */
const TRANSFER_TIMEOUT_MS = 15 * 60_000

/**
 * Transfere o código do commit `sha` do repositório da central (no Servidor do Opex) para a pasta de preparo do ambiente
 * no servidor `serverId`. O passo seguinte do deploy aplica o código (`transferApplyCommand`).
 *
 * As duas pontas vêm presas pelo deploy (`source`/`dest`): os mesmos alvos SSH que resolveram a ref e que aplicam o
 * código, mesmo que o cadastro mude no meio. Sem elas (fora de um deploy), lê os alvos atuais.
 */
export async function transferCentralCode(input: { repo: string; sha: string; environmentId: string; serverId: string; serverName: string; source?: SshTarget | null; dest?: SshTarget | null; onProgress?: (bytes: number) => void; signal?: AbortSignal }): Promise<{ bytes: number }> {
    const { archiveCommand, transferReceiveCommand } = await import("../commands")
    const { loadOpexTarget, loadServerTarget } = await import("./servers")
    const [opex, target] = await Promise.all([input.source ?? loadOpexTarget(), input.dest ?? loadServerTarget(input.serverId)])
    return streamBetween(sshEndpoint("O Servidor do Opex", opex), archiveCommand(input.repo, input.sha), sshEndpoint(input.serverName, target), transferReceiveCommand(input.environmentId), {
        onProgress: input.onProgress,
        signal: input.signal,
        timeoutMs: TRANSFER_TIMEOUT_MS,
    })
}

/** "12,4 MB" (pt-BR). */
export function formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`
    const units = ["KB", "MB", "GB"]
    let value = bytes / 1024
    let unit = 0
    while (value >= 1024 && unit < units.length - 1) {
        value /= 1024
        unit++
    }
    return `${value.toLocaleString("pt-BR", { maximumFractionDigits: 1, minimumFractionDigits: 1 })} ${units[unit]}`
}
