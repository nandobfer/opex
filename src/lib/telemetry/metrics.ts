import { processMetrics } from "@nandobfer/integracoes/telemetria/server"
import { mutationName } from "./operations"
import { telemetry } from "./server"

const RESULTS = ["ok", "client_error", "server_error"] as const

const countRequest = telemetry.counter("opex_api_requests_total")
const observeRequest = telemetry.histogram("opex_api_request_duration_seconds")

function operationName(method: string, pathname: string) {
    const path = pathname.replace(/^\/api\//, "/")
    const mutation = mutationName(method, path)
    if (mutation) return mutation
    if (/^\/tasks(?:\/|$)/.test(path)) return "tasks"
    if (/^\/agentic\/workbenches(?:\/|$)/.test(path)) return "workbenches"
    return "other"
}

/** Mede uma chamada de `withRoute`; `undefined` com a coleta desligada. */
export function startApiMeasurement() {
    if (!telemetry.settings().enabled) return undefined
    const start = performance.now()
    return (method: string, pathname: string, status: number) => {
        const operation = operationName(method, pathname)
        const result = status >= 500 ? "server_error" : status >= 400 ? "client_error" : "ok"
        // Os três resultados nascem juntos: sem o zero inicial, o Prometheus não vê o primeiro erro como aumento.
        for (const item of RESULTS) countRequest({ operation, result: item }, item === result ? 1 : 0)
        observeRequest({ operation }, (performance.now() - start) / 1000)
    }
}

export const renderMetrics = () =>
    telemetry.render(() => [...processMetrics(), "# TYPE opex_process_uptime_seconds gauge", `opex_process_uptime_seconds ${process.uptime()}`])
