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
    /** Repositório no GitHub (`dono/nome`), para saber quais entregas cada versão trouxe. */
    repository: string
}

/** Projetos acompanhados. A descoberta só preenche o que cada fonte sabe deles. */
export const TELEMETRY_PROJECTS: readonly TelemetryProjectDef[] = [
    { id: "opex", name: "Opex", domain: "opex.nandoburgos.dev", environment: "opex-prod-7000", repository: "nandobfer/opex" },
    { id: "zaturno", name: "Zaturno", domain: "zaturno.com.br", environment: "zaturno", repository: "nandobfer/zaturno-crm" },
    { id: "grimfight", name: "Grimfight", domain: "grimfight.com.br", environment: "grimfight", repository: "nandobfer/grimfight" },
    { id: "monnalisa", name: "Monnalisa", domain: "monnalisa.nandoburgos.dev", environment: "monnalisa", repository: "nandobfer/monnalisa" },
    { id: "fomia", name: "Fomia", domain: "fomia.nandoburgos.dev", environment: "fomia", repository: "nandobfer/fomia" },
    { id: "dndicas", name: "Dndicas", domain: "dndicas.com.br", environment: "dndicas-prod", repository: "nandobfer/dndicas" },
    { id: "portfolio", name: "Portfólio", domain: "nandoburgos.dev", environment: "nandoburgos-dev", repository: "nandobfer/portfolio-astro" },
    { id: "engramind", name: "Engramind", domain: "engramind.nandoburgos.dev", environment: "engramind-8000", repository: "nandobfer/engramind" },
]
