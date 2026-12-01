import type { OpencodeClient } from "@nandobfer/integracoes/modules/integrations/ia/ai/opencode-client"

/**
 * Comando no host pelo shell do OpenCode com a saída INTEIRA (OPE-232, revisão da prévia). O `runOpencodeShell` da
 * lib lê só os primeiros 20.000 caracteres (`limit: 20_000`, sem paginar) e faz `trim`: o diff da OPE-234 (52.982
 * caracteres) chegava cortado no meio de um trecho e a conferência falhava inteira.
 *
 * Paginação pelo contrato do cliente (`ShellOutputInput.cursor/limit` → `{ output, cursor, size, truncated }`): cada
 * página pede a partir do `cursor` devolvido pela anterior, até ler `size` caracteres, vir uma página vazia ou chegar
 * a `maxBytes`. Se o servidor devolver um `cursor` que não avança, o deslocamento segue pelo tamanho da página lida
 * (o mesmo resultado se o `cursor` for a posição inicial da página). A conferência com chamada real ficou pendente
 * (ver `aicontext/modules/sentinel-agent.md`, "Leitura do diff"); a falha aqui vira falha da conferência, nunca trava
 * a mesa.
 */

export interface HostCommandResult {
    exitCode: number | null
    status: string
    /** Saída sem `trim` (o diff precisa das linhas como vieram). */
    output: string
    /** Tamanho total informado pelo servidor (caracteres). */
    size: number
    /** Cortada em `maxBytes` (ou o servidor avisou que a saída guardada foi truncada). */
    truncated: boolean
}

const PAGE_LIMIT = 20_000
const POLL_MS = 400

const sleep = (ms: number, signal?: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, ms)
        signal?.addEventListener(
            "abort",
            () => {
                clearTimeout(timer)
                reject(signal.reason instanceof Error ? signal.reason : new Error("Operação cancelada"))
            },
            { once: true },
        )
    })

/** Parte do cliente do OpenCode usada aqui (os testes passam um dublê). */
export type HostShellClient = Pick<OpencodeClient, "shell">

export async function runHostCommandFull(client: HostShellClient, directory: string, command: string, options: { maxBytes: number; timeoutMs: number; signal?: AbortSignal }): Promise<HostCommandResult> {
    const location = { directory }
    const created = await client.shell.create({ location, command, timeout: options.timeoutMs }, { signal: options.signal })
    const id = created.data.id
    let info = created.data
    try {
        const deadline = Date.now() + options.timeoutMs + 5_000
        while (info.status === "running" && Date.now() < deadline) {
            await sleep(POLL_MS, options.signal)
            info = (await client.shell.get({ id, location }, { signal: options.signal })).data
        }
        let output = ""
        let cursor = 0
        let size = 0
        let truncated = false
        while (output.length < options.maxBytes) {
            const limit = Math.min(PAGE_LIMIT, options.maxBytes - output.length)
            const page = (await client.shell.output({ id, location, cursor, limit }, { signal: options.signal })).data
            size = page.size
            truncated ||= page.truncated
            if (!page.output) break
            output += page.output
            cursor = page.cursor > cursor ? page.cursor : cursor + page.output.length
            if (output.length >= size) break
        }
        if (output.length >= options.maxBytes && size > output.length) truncated = true
        return { exitCode: typeof info.exit === "number" ? info.exit : null, status: info.status, output, size, truncated }
    } finally {
        await client.shell.remove({ id, location }).catch(() => undefined)
    }
}
