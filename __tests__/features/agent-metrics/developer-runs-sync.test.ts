import { expect, it, vi } from "vitest"

/**
 * Execuções do desenvolvedor (`agentic_events` `turn-end`): os turnos do Agente Sentinela (OPE-235, `stage` no fim do
 * turno) ficam de fora — o Sentinela tem métricas próprias e contaria duas vezes custo e execuções.
 */

const mocks = vi.hoisted(() => ({ bulkWrite: vi.fn(), filters: [] as Record<string, unknown>[] }))

const events = [
    { workbenchId: "w1", seq: 3, ts: "2026-12-01T10:00:00Z", payload: { type: "turn-end", outcome: "succeeded", message: null, durationMs: 1000, costUsd: 0.5 } },
    { workbenchId: "w1", seq: 9, ts: "2026-12-01T10:05:00Z", payload: { type: "turn-end", outcome: "succeeded", message: null, durationMs: 500, costUsd: 0.02, stage: "plan_triage" } },
    { workbenchId: "w1", seq: 12, ts: "2026-12-01T10:30:00Z", payload: { type: "turn-end", outcome: "failed", message: "falhou", durationMs: 500, costUsd: 0, stage: "sentinel_review" } },
]

/** `$nin` do Mongo: documento sem o campo passa. */
const matches = (filter: Record<string, unknown>, event: (typeof events)[number]) => {
    const nin = (filter["payload.stage"] as { $nin?: string[] } | undefined)?.$nin ?? []
    const stage = (event.payload as { stage?: string }).stage
    return stage === undefined || !nin.includes(stage)
}

vi.mock("@/lib/db", () => ({ dbConnect: vi.fn() }))
vi.mock("@/lib/db/models/AgentMetrics", () => ({ AgentRun: { bulkWrite: mocks.bulkWrite }, AgentMetricTracking: {} }))
vi.mock("@/lib/db/models/Agentic", () => ({
    AgenticEvent: {
        find: (filter: Record<string, unknown>) => {
            mocks.filters.push(filter)
            return { select: () => ({ lean: async () => events.filter((event) => matches(filter, event)) }) }
        },
    },
    AgenticWorkbench: { find: () => ({ select: () => ({ lean: async () => [{ _id: "w1", taskId: "t1", taskCode: "OPX-1", taskTitle: "Exportar CSV", centralId: "c1" }] }) }) },
}))
vi.mock("@/features/agent-metrics/server/links", () => ({ createLinkResolver: () => async () => ({ clientId: null, projectId: null, taskTitle: "Exportar CSV" }) }))

import { syncAgentRuns } from "@/features/agent-metrics/server/sync"

it("os turnos do Sentinela (stage no turn-end) não viram execuções do desenvolvedor; os demais sim", async () => {
    expect(await syncAgentRuns(["desenvolvedor"])).toBe(1)
    expect(mocks.filters[0]).toMatchObject({ "payload.type": "turn-end", "payload.stage": { $nin: ["plan_triage", "sentinel_review"] } })
    const runs = mocks.bulkWrite.mock.calls[0]![0].map((op: { updateOne: { update: { $set: Record<string, unknown> } } }) => op.updateOne.update.$set)
    expect(runs).toEqual([expect.objectContaining({ agent: "desenvolvedor", dedupKey: "dev-turn:w1:3", costUsd: 0.5 })])
})
