import { TELEMETRY_PROJECTS } from "@/features/telemetry/constants"
import { DomainError } from "@/lib/api/route"
import { dbConnect } from "@/lib/db"
import { ObservabilityState, OperationLink, type IObservabilityState } from "@/lib/db/models/Observability"
import { OBSERVABILITY_QUERIES } from "../constants"
import { statsOf } from "../logic/merge"
import type { PanelHealthDto } from "../types"
import { readMeasurements } from "./history"
import { resolveWindow } from "./scope"
import { measuredOperations } from "./selection"

/** Desempenho do próprio painel e andamento da consolidação. Fica fora dos totais de qualquer projeto. */
export async function getPanelHealth(project: string, now = Date.now()): Promise<PanelHealthDto> {
    await dbConnect()
    if (!TELEMETRY_PROJECTS.some(({ id }) => id === project)) throw new DomainError(404, "Projeto sem métricas mapeadas no Opex", "UNKNOWN_PROJECT")
    const [{ panel }, state, measured, confirmed] = await Promise.all([
        readMeasurements("opex", "production", resolveWindow({ period: "7d" }, { kind: "owner" }, now), now),
        ObservabilityState.findById(`${project}|production`).lean<IObservabilityState>(),
        measuredOperations(project, "production"),
        OperationLink.distinct("operation", { project, state: "confirmed" }),
    ])
    const stats = (operation: string) => statsOf(panel.filter(({ row }) => row.operation === operation).map(({ row }) => row))
    const linked = new Set(confirmed)
    return {
        reads: OBSERVABILITY_QUERIES.map((query) => ({ query, stats: stats(`observability.${query}.read`) })).filter((item) => item.stats.count > 0),
        detail: stats("observability.detail.open"),
        association: { operations: measured.length, linked: measured.filter(({ operation }) => linked.has(operation)).length },
        lastRunAt: state?.lastRunAt?.toISOString() ?? null,
        consolidatedUntil: state?.consolidatedUntil?.toISOString() ?? null,
        lastError: state?.lastError ?? null,
    }
}
