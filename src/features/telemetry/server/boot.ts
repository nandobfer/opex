import { TELEMETRY_FLUSH_MS } from "@nandobfer/integracoes/telemetria/server"
import { loggerFor } from "@/lib/logger"
import { syncTelemetrySettings } from "./settings"
import { flushTelemetry, registerTelemetryRelease } from "./store"

const log = loggerFor({ feature: "telemetry" })

let registered = false
let running = false

/** Um ciclo da coleta. Uma etapa que falha não impede as outras e é repetida no ciclo seguinte. */
export async function runTelemetryCycle(): Promise<void> {
    if (running) return
    running = true
    const step = async (name: string, run: () => Promise<unknown>) => {
        try {
            await run()
        } catch (err) {
            log.warn({ err, step: name }, "Falha na coleta de telemetria")
        }
    }
    try {
        await step("settings", syncTelemetrySettings)
        if (!registered) {
            await step("release", async () => {
                await registerTelemetryRelease(new Date(performance.timeOrigin))
                registered = true
            })
        }
        await step("flush", () => flushTelemetry())
    } finally {
        running = false
    }
}

/** Liga a coleta sem bloquear o boot: lê a configuração, registra a versão e grava os resumos a cada 15 s. */
export function startTelemetry(): void {
    void runTelemetryCycle()
    setInterval(() => void runTelemetryCycle(), TELEMETRY_FLUSH_MS).unref()
}
