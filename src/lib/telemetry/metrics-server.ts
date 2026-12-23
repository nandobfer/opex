import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import { logger } from "@/lib/logger"
import { renderMetrics, telemetry } from "./metrics"

export function serveMetrics(req: IncomingMessage, res: ServerResponse) {
    const address = req.socket.remoteAddress?.replace(/^::ffff:/i, "")
    if (address !== "192.168.176.10") return res.writeHead(403).end()
    if (req.url !== "/metrics") return res.writeHead(404).end()
    if (req.method !== "GET") return res.writeHead(405, { Allow: "GET" }).end()
    res.writeHead(200, { "Content-Type": "text/plain; version=0.0.4; charset=utf-8" }).end(renderMetrics())
}

export function startMetricsServer() {
    if (telemetry.opexApiMetrics) return
    telemetry.opexApiMetrics = new Map()
    const server = createServer(serveMetrics)
    server.on("error", (err) => logger.error({ err }, "Falha no servidor privado de métricas"))
    // O Prometheus vem de outro container. A porta não é publicada pelo Compose.
    server.listen(9464, "0.0.0.0").unref()
}
