import { detachedReleaseCommand } from "@/features/local-docker/detached-commands"
import type { HostRunner } from "@/features/local-docker/server/shell"

/**
 * Build da prévia rodado pelo app (etapa "Subindo a prévia"): o `docker compose … up -d --build` roda
 * desacoplado no host do OpenCode (segundo plano + consultas curtas, resistente ao OpenCode descartar o
 * shell) e cada trecho da saída chega em `onOutput` — é o que a aba Build mostra ao vivo. O mesmo
 * `jobId` reencontra o comando já iniciado (retomada depois de reiniciar o app). O resultado fica no host até a mesa
 * gravá-lo (`releasePreviewBuild`): reiniciar entre o fim do comando e a gravação não perde o build.
 */

/** Intervalo entre as consultas da saída (a aba Build acompanha quase ao vivo). */
const POLL_MS = 700
const HEARTBEAT_MS = 30_000
/** Chamadas de início sem confirmação do host antes de devolver o fim como desconhecido (o início é idempotente pelo `jobId`). */
const START_ATTEMPTS = 3
const START_RETRY_MS = 2_000
/** Final da saída levado ao agente quando o build falha. */
const TAIL_LINES = 150
const TAIL_CHARS = 12_000

export interface PreviewBuildInput {
    /** Comando completo (entra no worktree e roda o compose). */
    run: string
    jobId: string
    timeoutMs: number
    signal: AbortSignal
    onOutput: (chunk: string) => void
    /** Retomada: só acompanha o job já iniciado, nunca roda o comando de novo. */
    follow?: boolean
    /** Job reservado antes de o app reiniciar, sem confirmação: um envio anterior dele pode ter chegado ao host. */
    maybeStarted?: boolean
    /** Logo antes de cada envio do início ao host (não vale para `follow`). */
    beforeStart?: () => Promise<void>
    /** O host confirmou o job: o acompanhamento começou. */
    onFollowing?: () => void
    /** Sinal de vida da mesa enquanto o build roda (o turno do agente não está em andamento). */
    heartbeat?: () => Promise<void>
}

export interface PreviewBuildResult {
    /** `null` = o comando não terminou (cancelado, tempo esgotado ou sumiu do host). */
    exitCode: number | null
    /** Final da saída (onde ficam os erros). */
    tail: string
    /** Não se sabe se o comando rodou ou como terminou: ele pode seguir no host, e o job não pode ser descartado. */
    outcomeUnknown?: boolean
}

/** Últimas linhas de uma saída (sem os códigos de cor do terminal). */
export function outputTail(output: string, lines = TAIL_LINES, maxChars = TAIL_CHARS): string {
    const plain = output.replace(/\x1b\[[0-9;]*m/g, "").replace(/\r(?!\n)/g, "\n")
    return plain.split("\n").slice(-lines).join("\n").slice(-maxChars).trim()
}

async function defaultRunner(): Promise<HostRunner> {
    return (await import("@/features/local-docker/server/shell")).runOnHost
}

export async function runPreviewBuild(input: PreviewBuildInput, runner?: HostRunner): Promise<PreviewBuildResult> {
    const run = runner ?? (await defaultRunner())
    const beat = input.heartbeat ? setInterval(() => void input.heartbeat?.().catch(() => undefined), HEARTBEAT_MS) : null
    beat?.unref?.()
    try {
        let confirmed = false
        /** Um envio anterior pode ter iniciado o build: até o host reconhecer o job, a resposta do reenvio não é o resultado dele. */
        let maybeStarted = input.maybeStarted === true
        const onFollowing = () => {
            confirmed = true
            input.onFollowing?.()
        }
        for (let attempt = 1; ; attempt++) {
            const result = await run(input.run, input.timeoutMs, { detached: true, jobId: input.jobId, pollMs: POLL_MS, signal: input.signal, onOutput: input.onOutput, keep: true, ...(input.follow ? { follow: true } : {}), ...(maybeStarted ? { maybeStarted: true } : {}), beforeStart: input.beforeStart, onFollowing })
            const unknown = result.outcomeUnknown === true || (maybeStarted && !confirmed)
            // Início sem confirmação: repete a chamada com o mesmo job, que o host reencontra se ele já começou.
            if (unknown && !confirmed && !input.follow && !input.signal.aborted && attempt < START_ATTEMPTS) {
                maybeStarted = true
                await new Promise((resolve) => setTimeout(resolve, START_RETRY_MS))
                continue
            }
            return { exitCode: unknown ? null : result.exitCode, tail: outputTail(result.output), ...(unknown ? { outcomeUnknown: true } : {}) }
        }
    } finally {
        if (beat) clearInterval(beat)
    }
}

/** Encerra e apaga o job do host depois de o resultado estar gravado na mesa (melhor esforço); um envio atrasado dele não roda mais. */
export async function releasePreviewBuild(jobId: string, runner?: HostRunner): Promise<void> {
    try {
        const run = runner ?? (await defaultRunner())
        await run(detachedReleaseCommand(jobId), 30_000, { quiet: true, retryOnLost: true })
    } catch {
        // a pasta fica no host; o resultado já está gravado
    }
}
