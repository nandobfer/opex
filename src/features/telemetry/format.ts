import type { TelemetryEnvironment, TelemetryErrorType } from "@nandobfer/integracoes/telemetria"
import { formatNumberBR } from "@/lib/format"
import type { TelemetryReleaseDto, TelemetrySourceDto, TelemetrySourceState } from "./types"

export const ENVIRONMENT_LABELS: Record<TelemetryEnvironment, string> = { production: "Produção", preview: "Prévias", development: "Desenvolvimento" }

export const SOURCE_LABELS: Record<TelemetrySourceDto["id"], string> = { app: "Opex", prometheus: "Prometheus", umami: "Umami" }

export type StateTone = "success" | "warning" | "destructive" | "muted"

export const SOURCE_STATES: Record<TelemetrySourceState, { label: string; tone: StateTone }> = {
    receiving: { label: "Recebendo", tone: "success" },
    off: { label: "Coleta desligada", tone: "muted" },
    unused: { label: "Sem uso", tone: "warning" },
    denied: { label: "Acesso negado", tone: "destructive" },
    transport: { label: "Falha de transporte", tone: "destructive" },
    unconfigured: { label: "Não configurado", tone: "warning" },
    unchecked: { label: "Não verificado", tone: "muted" },
    not_applicable: { label: "Não se aplica a este ambiente", tone: "muted" },
}

export const ERROR_LABELS: Record<TelemetryErrorType, string> = {
    validation: "Dados inválidos",
    unauthorized: "Sem acesso",
    not_found: "Não encontrado",
    conflict: "Conflito",
    rate_limited: "Limite de envios",
    timeout: "Tempo esgotado",
    network: "Rede",
    server: "Servidor",
    unknown: "Desconhecido",
}

export const formatCount = (value: number) => formatNumberBR(value, 0)

/** `850 ms`, `1,25 s`. */
export const formatMs = (ms: number) => (ms < 1000 ? `${formatCount(ms)} ms` : `${new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 }).format(ms / 1000)} s`)

export const formatShare = (part: number, total: number) => (total > 0 ? `${formatNumberBR((part / total) * 100, 0)}%` : "0%")

/** Versão e commit curto; `null` quando nada identifica a publicação. */
export function releaseText({ version, commit }: Pick<TelemetryReleaseDto, "version" | "commit">): string | null {
    const parts = [version && `v${version.replace(/^v/, "")}`, commit?.slice(0, 7)].filter(Boolean)
    return parts.length > 0 ? parts.join(" · ") : null
}
