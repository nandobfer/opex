/** Chave de infraestrutura exclusiva do override de produção, inclusive para imagens usadas em prévias. */
export function productionTelemetryEnabled(): boolean {
    return process.env.NODE_ENV === "production" && process.env.OPEX_PRODUCTION_TELEMETRY === "1" && process.env.OPEX_PREVIEW !== "1"
}
