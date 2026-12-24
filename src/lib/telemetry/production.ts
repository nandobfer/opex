import type { TelemetryEnvironment } from "@nandobfer/integracoes/telemetria"

/** Chave de infraestrutura exclusiva do override de produção, inclusive para imagens usadas em prévias. */
export function productionTelemetryEnabled(): boolean {
    return process.env.NODE_ENV === "production" && process.env.OPEX_PRODUCTION_TELEMETRY === "1" && process.env.OPEX_PREVIEW !== "1"
}

/** Ambiente dos sinais deste processo. Só o deploy oficial é produção: as prévias usam o mesmo banco. */
export function telemetryEnvironment(): TelemetryEnvironment {
    if (process.env.OPEX_PREVIEW === "1") return "preview"
    return productionTelemetryEnabled() ? "production" : "development"
}
