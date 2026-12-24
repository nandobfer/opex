import { TELEMETRIA_INTEGRATION_ID, telemetrySettingsOf, type TelemetriaValues } from "@nandobfer/integracoes/telemetria/integration"
import type { TelemetryEnvironment, TelemetrySettings } from "@nandobfer/integracoes/telemetria"
import { persistence } from "@nandobfer/integracoes/server"
import { dbConnect } from "@/lib/db"
import "@/lib/integrations/runtime"
import { publishAppEvent } from "@/lib/pusher/channels"
import { telemetryEnvironment } from "@/lib/telemetry/production"
import { telemetry } from "@/lib/telemetry/server"
import { TELEMETRY_CONFIG_UPDATED_EVENT } from "../constants"
import type { TelemetryConfigDto } from "../types"

/** Configuração salva, sem o cache de 30 s da central: outro processo precisa perceber a troca em até 15 s. */
async function storedValues(): Promise<Partial<TelemetriaValues> | null> {
    await dbConnect()
    const configs = await (await persistence()).configs.list()
    return configs.find((config) => config.integrationId === TELEMETRIA_INTEGRATION_ID)?.publicValues ?? null
}

export async function savedTelemetrySettings(environment: TelemetryEnvironment): Promise<TelemetrySettings> {
    return telemetrySettingsOf(await storedValues(), environment)
}

/** Aplica a configuração salva neste processo e avisa as telas quando ela muda. */
export async function syncTelemetrySettings(): Promise<TelemetryConfigDto> {
    const environment = telemetryEnvironment()
    const next = await savedTelemetrySettings(environment)
    const current = telemetry.settings()
    if (current.enabled !== next.enabled || current.sampleRate !== next.sampleRate) {
        telemetry.configure(next)
        await publishAppEvent(TELEMETRY_CONFIG_UPDATED_EVENT, { environment })
    }
    return { environment, ...next }
}
