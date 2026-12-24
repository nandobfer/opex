import type { TelemetryEnvironment, TelemetryErrorType, TelemetryRejection, TelemetrySettings, TelemetrySide } from "@nandobfer/integracoes/telemetria"

export interface TelemetryConfigDto extends TelemetrySettings {
    environment: TelemetryEnvironment
}

/** Situação de uma fonte de sinais. */
/** `partial`: chegaram medições, mas outras se perderam. */
export type TelemetrySourceState = "receiving" | "partial" | "off" | "unused" | "denied" | "transport" | "unconfigured" | "unchecked" | "not_applicable"

export interface TelemetrySourceDto {
    id: "browser" | "server" | "prometheus" | "umami"
    state: TelemetrySourceState
    /** O que fazer ou o que aconteceu, em uma frase. */
    message: string | null
    /** Último sinal recebido (navegador e servidor) ou última coleta (Prometheus). */
    lastAt: string | null
    /** Última verificação da fonte externa. */
    checkedAt: string | null
}

export interface TelemetryReleaseDto {
    version: string | null
    buildId: string | null
    commit: string | null
    startedAt: string | null
}

/** Uma versão e o que ela mediu, por operação. */
export interface TelemetryReleaseOperationsDto extends TelemetryReleaseDto {
    count: number
    operations: TelemetryOperationDto[]
}

export interface TelemetryOperationDto {
    name: string
    label: string
    description: string | null
    side: TelemetrySide
    /** Medições recebidas no período. */
    count: number
    /** Total estimado sem a amostragem. */
    estimated: number
    ok: number
    error: number
    cancelled: number
    errors: { type: TelemetryErrorType; count: number }[]
    averageMs: number | null
    /** Limite superior da faixa do percentil 95, em ms; `null` sem medições. */
    p95Ms: number | null
    /** O percentil 95 passou da última faixa: `p95Ms` é o piso. */
    p95Above: boolean
    lastAt: string | null
    /** Contagem no Prometheus no mesmo período; `null` = não verificada, sem amostras suficientes ou de versão não comprovada. */
    prometheus: { count: number; errors: number } | null
    /**
     * Evento correspondente no Umami e a contagem em 7 dias (por versão, no período do diagnóstico; `count: null` = não
     * comprovada). `null` = a operação não gera evento.
     */
    umami: { event: string; count: number | null } | null
}

export interface TelemetryTransportDto {
    batches: number
    dropped: number
    failed: number
    /** Medições em lotes que o servidor recusou. */
    refused: number
    /** Lotes recusados e a divisão por motivo. */
    rejected: number
    rejectedBy: { reason: TelemetryRejection; count: number }[]
    /** Medições sem espaço por causa do limite de séries. */
    limited: number
    sends: number
    /** Tempo médio de um envio, em ms. */
    averageSendMs: number | null
}

export interface TelemetryDiagnosticsDto {
    environment: TelemetryEnvironment
    /** Ambiente deste processo. */
    currentEnvironment: TelemetryEnvironment
    settings: TelemetrySettings
    hours: number
    sources: TelemetrySourceDto[]
    operations: TelemetryOperationDto[]
    transport: TelemetryTransportDto
    /** Versões com medições no período, da mais recente para a mais antiga. */
    releases: TelemetryReleaseOperationsDto[]
}

export interface TelemetryProjectDto {
    id: string
    name: string
    /** Alvo cadastrado no Prometheus; `null` = sem cadastro ou nunca verificado. */
    prometheus: { up: boolean; lastScrapeAt: string | null; checkedAt: string; sdk: boolean; enabled: boolean | null } | null
    /** Site cadastrado no Umami. */
    umami: { domain: string | null; pageviews: number; events: number; checkedAt: string } | null
    version: string | null
    commit: string | null
}

export interface TelemetryCoverageDto {
    days: number
    checkedAt: string | null
    sources: { id: "prometheus" | "umami"; state: TelemetrySourceState; message: string | null; checkedAt: string | null }[]
    projects: TelemetryProjectDto[]
}
