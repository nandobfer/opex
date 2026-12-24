import { mutationName } from "./operations"

const limits = [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30]

function operationName(method: string, pathname: string) {
    const path = pathname.replace(/^\/api\//, "/")
    const mutation = mutationName(method, path)
    if (mutation) return mutation
    if (/^\/tasks(?:\/|$)/.test(path)) return "tasks"
    if (/^\/agentic\/workbenches(?:\/|$)/.test(path)) return "workbenches"
    return "other"
}

function counters() {
    return { ok: 0, client_error: 0, server_error: 0, seconds: 0, buckets: limits.map(() => 0) }
}

// A instrumentação e as rotas podem estar em bundles distintos do mesmo processo Node.
export const telemetry = globalThis as typeof globalThis & {
    opexApiMetrics?: Map<ReturnType<typeof operationName>, ReturnType<typeof counters>>
}

export function startApiMeasurement() {
    const metrics = telemetry.opexApiMetrics
    if (!metrics) return undefined
    const start = performance.now()
    return (method: string, pathname: string, status: number) => {
        const duration = (performance.now() - start) / 1000
        const operation = operationName(method, pathname)
        const stats = metrics.get(operation) ?? counters()
        stats[status >= 500 ? "server_error" : status >= 400 ? "client_error" : "ok"]++
        stats.seconds += duration
        limits.forEach((limit, index) => {
            if (duration <= limit) stats.buckets[index]++
        })
        metrics.set(operation, stats)
    }
}

export function renderMetrics(): string {
    const requests = ["# TYPE opex_api_requests_total counter"]
    const duration = "opex_api_request_duration_seconds"
    const histogram = [`# TYPE ${duration} histogram`]
    for (const [operation, stats] of telemetry.opexApiMetrics ?? []) {
        const label = `operation="${operation}"`
        for (const result of ["ok", "client_error", "server_error"] as const) {
            requests.push(`opex_api_requests_total{${label},result="${result}"} ${stats[result]}`)
        }
        const count = stats.ok + stats.client_error + stats.server_error
        limits.forEach((limit, index) => histogram.push(`${duration}_bucket{${label},le="${limit}"} ${stats.buckets[index]}`))
        histogram.push(`${duration}_bucket{${label},le="+Inf"} ${count}`, `${duration}_sum{${label}} ${stats.seconds}`, `${duration}_count{${label}} ${count}`)
    }
    const memory = process.memoryUsage()
    const cpu = process.cpuUsage()
    return [
        ...requests,
        ...histogram,
        "# TYPE process_cpu_seconds_total counter",
        `process_cpu_seconds_total ${(cpu.user + cpu.system) / 1e6}`,
        "# TYPE process_resident_memory_bytes gauge",
        `process_resident_memory_bytes ${memory.rss}`,
        "# TYPE nodejs_heap_size_used_bytes gauge",
        `nodejs_heap_size_used_bytes ${memory.heapUsed}`,
        "# TYPE opex_process_uptime_seconds gauge",
        `opex_process_uptime_seconds ${process.uptime()}`,
        "",
    ].join("\n")
}
