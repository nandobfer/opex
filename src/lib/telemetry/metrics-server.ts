import { metricsRequestHandler, startMetricsEndpoint } from "@nandobfer/integracoes/telemetria/server"
import { logger } from "@/lib/logger"
import { renderMetrics } from "./metrics"

/** IP fixo do Prometheus na `prometheus-network`. A porta não é publicada pelo Compose. */
const options = { render: renderMetrics, allowedAddresses: ["192.168.176.10"] }

export const serveMetrics = metricsRequestHandler(options)

export function startMetricsServer() {
    startMetricsEndpoint({ ...options, port: 9464, onError: (err) => logger.error({ err }, "Falha no servidor privado de métricas") })
}
