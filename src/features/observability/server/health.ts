import { dbConnect } from "@/lib/db"
import { ObservabilityState, OperationLink, type IObservabilityState } from "@/lib/db/models/Observability"
import { OBSERVABILITY_QUERIES, OPEX_PROJECT } from "../constants"
import { statsOf } from "../logic/merge"
import type { PanelHealthDto } from "../types"
import { readMeasurements } from "./history"
import { requireObservedProject } from "./registry"
import { resolveWindow } from "./scope"
import { measuredOperations } from "./selection"

/** Desempenho do próprio painel e andamento da consolidação. Fica fora dos totais de qualquer projeto. */
export async function getPanelHealth(project: string, now = Date.now()): Promise<PanelHealthDto> {
    await dbConnect()
    const [observed, opex] = await Promise.all([requireObservedProject(project), requireObservedProject(OPEX_PROJECT)])
    const [{ panel }, state, measured, confirmed] = await Promise.all([
        readMeasurements(opex, "production", resolveWindow({ period: "7d" }, { kind: "owner" }, now), now),
        ObservabilityState.findById(`${project}|production`).lean<IObservabilityState>(),
        measuredOperations(observed, "production"),
        OperationLink.distinct("operation", { project, state: "confirmed" }),
    ])
    const stats = (operation: string) => statsOf(panel.filter(({ row }) => row.operation === operation).map(({ row }) => row))
    const linked = new Set(confirmed)
    return {
        reads: OBSERVABILITY_QUERIES.map((query) => ({ query, stats: stats(`observability.${query}.read`) })).filter((item) => item.stats.count > 0),
        detail: stats("observability.detail.open"),
        registry: { save: stats("observability.project.save"), check: stats("observability.project.check") },
        association: { operations: measured.length, linked: measured.filter(({ operation }) => linked.has(operation)).length },
        lastRunAt: state?.lastRunAt?.toISOString() ?? null,
        consolidatedUntil: state?.consolidatedUntil?.toISOString() ?? null,
        lastError: state?.lastError ?? null,
    }
}
