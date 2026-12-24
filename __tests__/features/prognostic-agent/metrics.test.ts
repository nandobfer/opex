import { beforeEach, expect, it, vi } from "vitest"

/** Indicadores do Agente Prognóstico (OPE-277): falhas por etapa e entregas com base suficiente, na página e no painel comum. */

const mocks = vi.hoisted(() => ({ bulkWrite: vi.fn() }))

vi.mock("@/lib/db", () => ({ dbConnect: vi.fn() }))
vi.mock("@/lib/db/models/Prognostic", async () => (await import("../../helpers/prognostic")).prognosticModels())
vi.mock("@/lib/db/models/AgentMetrics", () => ({ AgentRun: { bulkWrite: mocks.bulkWrite }, AgentMetricTracking: {} }))
vi.mock("@/features/agent-metrics/server/links", () => ({ createLinkResolver: () => async () => ({ clientId: null, projectId: null, taskId: null, taskCode: null, taskTitle: "Épico" }) }))

import type { MetricsContext } from "@/features/agent-metrics/server/context"
import { syncAgentRuns } from "@/features/agent-metrics/server/sync"
import { prognosticMetrics } from "@/features/prognostic-agent/server/metrics"
import { check, DAY, EPIC, finding, objectId, prognosticDb, report, resetPrognostic } from "../../helpers/prognostic"

const checks = (ready: number, total: number) => [check({ taskId: null, code: null, ready: false }), ...Array.from({ length: total }, (_, index) => check({ taskId: objectId(index), ready: index < ready }))]
const add = (change: Record<string, unknown>) =>
    prognosticDb.runs.create({ epicId: EPIC, status: "completed", stage: "validating", checks: [], report: null, proposals: [], message: null, usage: { steps: 1, inputTokens: 1, outputTokens: 1 }, cost: { effectiveUsd: null }, startedAt: new Date(Date.now() - 60_000), finishedAt: new Date(), ...change })

beforeEach(async () => {
    vi.clearAllMocks()
    resetPrognostic()
    await add({ checks: checks(1, 10), report: report([finding()]) })
    await add({ checks: checks(10, 10), report: report([]) })
    await add({ status: "failed", stage: "collecting" })
    await add({ status: "failed", stage: "validating", checks: checks(1, 1) })
    await add({ status: "interrupted", stage: "analyzing" })
})

it("a página soma as entregas com base e separa cada fim sem resultado pela etapa", async () => {
    const range = { from: new Date(Date.now() - DAY), to: new Date(Date.now() + DAY) }
    const part = await prognosticMetrics({ range, mode: "day", bucket: { mode: "day", from: range.from, to: range.to } } as unknown as MetricsContext)
    const evidence = part.kpis.find(({ id }) => id === "evidence")
    expect(evidence).toMatchObject({ hint: "12 de 21 entregas conferidas na coleta" })
    expect(evidence?.value).toBeCloseTo(12 / 21)
    expect(part.kpis.filter(({ id }) => ["failed", "interrupted"].includes(id)).map(({ value }) => value)).toEqual([2, 1])
    expect(part.bars.find(({ id }) => id === "terminalStage")?.items.map(({ key, value }) => [key, value])).toEqual([
        ["failed:collecting", 1],
        ["failed:validating", 1],
        ["interrupted:analyzing", 1],
    ])
})

it("o painel comum recebe a etapa e o numerador e denominador das entregas", async () => {
    await syncAgentRuns(["prognostico"])
    const data = mocks.bulkWrite.mock.calls[0]![0].map((op: { updateOne: { update: { $set: { data: unknown } } } }) => op.updateOne.update.$set.data)
    expect(data).toEqual([
        { status: "completed", stage: "validating", deliveriesChecked: 10, deliveriesReady: 1 },
        { status: "completed", stage: "validating", deliveriesChecked: 10, deliveriesReady: 10 },
        { status: "failed", stage: "collecting", deliveriesChecked: 0, deliveriesReady: 0 },
        { status: "failed", stage: "validating", deliveriesChecked: 1, deliveriesReady: 1 },
        { status: "interrupted", stage: "analyzing", deliveriesChecked: 0, deliveriesReady: 0 },
    ])
})
