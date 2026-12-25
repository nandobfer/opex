import { safeErr } from "@/features/secretary-agent/server/log"

const MAX_FRAMES = 4

/**
 * Erro para o log: classe, status e onde aconteceu. A mensagem fica de fora porque pode repetir credencial, o dossiê ou a resposta
 * do provedor.
 */
export function errorForLog(error: unknown): { errorKind: string; status?: number; at?: string[] } {
    const frames = error instanceof Error ? (error.stack ?? "").split("\n").filter((line) => /^\s+at .+:\d+:\d+\)?$/.test(line)) : []
    return { ...safeErr(error), ...(frames.length ? { at: frames.slice(0, MAX_FRAMES).map((line) => line.trim()) } : {}) }
}
