import type { TelemetryEnvironment, TelemetryErrorType, TelemetryRejection } from "@nandobfer/integracoes/telemetria"
import { formatNumberBR } from "@/lib/format"
import type { TelemetryReleaseDto, TelemetrySourceDto, TelemetrySourceState, TelemetryTransportDto } from "./types"

export const ENVIRONMENT_LABELS: Record<TelemetryEnvironment, string> = { production: "Produção", preview: "Prévias", development: "Desenvolvimento" }

export const SOURCE_LABELS: Record<TelemetrySourceDto["id"], string> = { browser: "Navegador", server: "Servidor", prometheus: "Prometheus", umami: "Umami" }

export type StateTone = "success" | "warning" | "destructive" | "muted"

export const SOURCE_STATES: Record<TelemetrySourceState, { label: string; tone: StateTone }> = {
    receiving: { label: "Recebendo", tone: "success" },
    partial: { label: "Recebendo com perdas", tone: "warning" },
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

export const REJECTION_LABELS: Record<TelemetryRejection, string> = {
    unauthorized: "Sem acesso",
    origin: "Outra origem",
    rate: "Limite de envios",
    type: "Tipo de conteúdo inválido",
    size: "Lote grande demais",
    schema: "Fora do contrato",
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

export const rejectionText = (rejectedBy: TelemetryTransportDto["rejectedBy"]) => rejectedBy.map(({ reason, count }) => `${REJECTION_LABELS[reason]}: ${formatCount(count)}`).join(", ")

/** O que se perdeu entre o navegador e o servidor, por categoria. */
export function lossText({ dropped, failed, refused, rejected, rejectedBy }: TelemetryTransportDto): string {
    const reasons = rejectionText(rejectedBy)
    const parts = [
        failed > 0 && `medições perdidas por falha de envio: ${formatCount(failed)}`,
        dropped > 0 && `medições descartadas por fila cheia: ${formatCount(dropped)}`,
        refused > 0 && `medições recusadas: ${formatCount(refused)}`,
        rejected > 0 && `lotes recusados: ${formatCount(rejected)}${reasons && ` (${reasons})`}`,
    ].filter((part) => part !== false)
    const text = parts.join("; ")
    return text && `${text[0]!.toUpperCase()}${text.slice(1)}.`
}
