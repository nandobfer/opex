import { createTelemetryServer } from "@nandobfer/integracoes/telemetria/server"
import { TELEMETRY_CATALOG } from "@/features/telemetry/catalog"
import { PANEL_FEATURE } from "@/features/observability/constants"
import { recordEvidence } from "./evidence"
import { currentRelease } from "./release"

/**
 * Coleta deste processo. A instrumentação e as rotas ficam em bundles distintos, mas somam nos mesmos contadores (`key`).
 * Começa desligada: `src/features/telemetry/server/settings.ts` aplica a configuração salva.
 */
export const telemetry = createTelemetryServer({
    catalog: TELEMETRY_CATALOG,
    key: "opex",
    release: currentRelease(),
    // Erros e lentidão viram ocorrências. O próprio painel fica de fora: consultá-lo não pode gerar evidência.
    onMeasurement: ({ operation, feature, outcome, errorType, durationMs, release, at }) => {
        if (feature !== PANEL_FEATURE && outcome !== "cancelled") recordEvidence({ operation, durationMs, errorType: outcome === "error" ? (errorType ?? "unknown") : null, releaseId: release.buildId, at })
    },
})
