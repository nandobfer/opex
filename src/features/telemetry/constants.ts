export const TELEMETRY_QUERY_KEY = "telemetry"
export const TELEMETRY_CONFIG_KEY = [TELEMETRY_QUERY_KEY, "config"] as const

/** Medições novas gravadas (`{ environment }`), no máximo uma vez por gravação dos resumos. */
export const TELEMETRY_UPDATED_EVENT = "telemetry-updated"
/** A coleta foi ligada, desligada ou mudou de amostragem (`{ environment }`). */
export const TELEMETRY_CONFIG_UPDATED_EVENT = "telemetry-config-updated"

export const TELEMETRY_TABS = ["geral", "diagnostico", "cobertura", "debug"] as const
export type TelemetryTab = (typeof TELEMETRY_TABS)[number]

/** Período do diagnóstico e das contagens do Prometheus. */
export const DIAGNOSTICS_HOURS = 24
/** Versões que o diagnóstico consulta no Umami, uma requisição por versão. */
export const UMAMI_RELEASES_LIMIT = 20
/** Período das contagens do Umami na cobertura. */
export const COVERAGE_DAYS = 7

export const PROMETHEUS_URL = "http://prometheus:9090"
export const UMAMI_URL = "https://analytics.nandoburgos.dev"
