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

export interface TelemetryProjectDef {
    /** Label `project` do Prometheus. */
    id: string
    name: string
    /** Domínio do site no Umami. */
    domain: string
    /** Slug do ambiente cadastrado no Opex. */
    environment: string
}

/** Projetos acompanhados. A descoberta só preenche o que cada fonte sabe deles. */
export const TELEMETRY_PROJECTS: readonly TelemetryProjectDef[] = [
    { id: "opex", name: "Opex", domain: "opex.nandoburgos.dev", environment: "opex-prod-7000" },
    { id: "zaturno", name: "Zaturno", domain: "zaturno.com.br", environment: "zaturno" },
    { id: "grimfight", name: "Grimfight", domain: "grimfight.com.br", environment: "grimfight" },
    { id: "monnalisa", name: "Monnalisa", domain: "monnalisa.nandoburgos.dev", environment: "monnalisa" },
    { id: "fomia", name: "Fomia", domain: "fomia.nandoburgos.dev", environment: "fomia" },
    { id: "dndicas", name: "Dndicas", domain: "dndicas.com.br", environment: "dndicas-prod" },
    { id: "portfolio", name: "Portfólio", domain: "nandoburgos.dev", environment: "nandoburgos-dev" },
    { id: "engramind", name: "Engramind", domain: "engramind.nandoburgos.dev", environment: "engramind-8000" },
]
