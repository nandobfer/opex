import { createTelemetryServer } from "@nandobfer/integracoes/telemetria/server"
import { TELEMETRY_CATALOG } from "@/features/telemetry/catalog"
import { currentRelease } from "./release"

/**
 * Coleta deste processo. A instrumentação e as rotas ficam em bundles distintos, mas somam nos mesmos contadores (`key`).
 * Começa desligada: `src/features/telemetry/server/settings.ts` aplica a configuração salva.
 */
export const telemetry = createTelemetryServer({ catalog: TELEMETRY_CATALOG, key: "opex", release: currentRelease() })
