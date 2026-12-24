import type { IObservabilityEvidence } from "@/lib/db/models/Observability"
import { DAY_MS, EVIDENCE_HOURLY_LIMIT, EVIDENCE_RETENTION_DAYS, EVIDENCE_SLOW_MS, HOUR_MS } from "@/features/observability/constants"
import { telemetryEnvironment } from "./production"
import { currentRelease } from "./release"

/**
 * Ocorrências que explicam um número do painel (OPE-276): erros e operações lentas. Só valores fechados: sem mensagem, URL,
 * identificador ou conteúdo. O detalhe fica no log do servidor, achado pela `ref`.
 */

export interface EvidenceInput {
    operation: string
    durationMs: number
    errorType: string | null
    status?: number | null
    ref?: string | null
    /** Build que mediu; ausente = o deste processo. */
    releaseId?: string | null
    at?: number
}

type Pending = Omit<IObservabilityEvidence, "expiresAt">
interface EvidenceBuffer {
    items: Pending[]
    timer: NodeJS.Timeout | null
}

/** A instrumentação e as rotas ficam em bundles distintos e dividem a mesma fila. */
const buffer: EvidenceBuffer = ((globalThis as { __opexEvidence?: EvidenceBuffer }).__opexEvidence ??= { items: [], timer: null })
const FLUSH_MS = 5_000
/** Pedidos recusados (4xx) são comuns e não podem tomar o lugar das falhas. */
const REFUSED_LIMIT = EVIDENCE_HOURLY_LIMIT / 2
const REFUSED = ["client", "validation", "unauthorized", "not_found", "conflict", "rate_limited"]

const isRefused = ({ kind, errorType }: Pick<Pending, "kind" | "errorType">) => kind === "error" && REFUSED.includes(errorType ?? "")
export const isSlow = (durationMs: number) => durationMs >= EVIDENCE_SLOW_MS

export function recordEvidence({ operation, durationMs, errorType, status = null, ref = null, releaseId, at = Date.now() }: EvidenceInput): void {
    if (!errorType && !isSlow(durationMs)) return
    // Uma rajada de erros não pode crescer sem limite na memória; o que passar daqui também não caberia na hora.
    if (buffer.items.length >= EVIDENCE_HOURLY_LIMIT * 2) return
    buffer.items.push({
        project: "opex",
        environment: telemetryEnvironment(),
        at: new Date(at),
        hour: new Date(Math.floor(at / HOUR_MS) * HOUR_MS),
        operation,
        kind: errorType ? "error" : "slow",
        errorType,
        status,
        durationMs: Math.round(durationMs),
        releaseId: releaseId === undefined ? currentRelease().buildId : releaseId,
        ref,
    })
    if (buffer.timer) return
    buffer.timer = setTimeout(() => void flushEvidence(), FLUSH_MS)
    buffer.timer.unref?.()
}

/** Grava o que está na fila até o limite da hora, com as falhas antes dos pedidos recusados. */
export async function flushEvidence(): Promise<void> {
    if (buffer.timer) clearTimeout(buffer.timer)
    buffer.timer = null
    const items = buffer.items.splice(0)
    if (items.length === 0) return
    try {
        const [{ dbConnect }, { ObservabilityEvidence }] = await Promise.all([import("@/lib/db"), import("@/lib/db/models/Observability")])
        await dbConnect()
        const accepted: IObservabilityEvidence[] = []
        for (const hour of new Set(items.map((item) => item.hour.getTime()))) {
            const own = items.filter((item) => item.hour.getTime() === hour).sort((a, b) => Number(isRefused(a)) - Number(isRefused(b)))
            const scope = { environment: own[0].environment, hour: new Date(hour) }
            const [saved, savedRefused] = await Promise.all([ObservabilityEvidence.countDocuments(scope), ObservabilityEvidence.countDocuments({ ...scope, kind: "error", errorType: { $in: REFUSED } })])
            let left = EVIDENCE_HOURLY_LIMIT - saved
            let leftRefused = REFUSED_LIMIT - savedRefused
            for (const item of own) {
                if (left <= 0) break
                if (isRefused(item) && leftRefused-- <= 0) continue
                left--
                accepted.push({ ...item, expiresAt: new Date(item.at.getTime() + EVIDENCE_RETENTION_DAYS * DAY_MS) })
            }
        }
        if (accepted.length > 0) await ObservabilityEvidence.insertMany(accepted, { ordered: false })
    } catch (error) {
        const { loggerFor } = await import("@/lib/logger")
        loggerFor({ feature: "observability" }).warn({ err: error, lost: items.length }, "[observability] ocorrências não gravadas")
    }
}
