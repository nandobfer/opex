import { beforeEach, expect, it, vi } from "vitest"

/** Indicadores do Agente Prognóstico (OPE-277): falhas por etapa e entregas com base suficiente, na página e no painel comum. */

const mocks = vi.hoisted(() => ({ bulkWrite: vi.fn() }))

vi.mock("@/lib/db", () => ({ dbConnect: vi.fn() }))
vi.mock("@/lib/db/models/Prognostic", async () => (await import("../../helpers/prognostic")).prognosticModels())
vi.mock("@/lib/db/models/PrognosticMonitor", async () => (await import("../../helpers/prognostic")).monitorModels())
vi.mock("@/lib/db/models/AgentMetrics", () => ({ AgentRun: { bulkWrite: mocks.bulkWrite }, AgentMetricTracking: {} }))
vi.mock("@/features/agent-metrics/server/links", () => ({ createLinkResolver: () => async () => ({ clientId: null, projectId: null, taskId: null, taskCode: null, taskTitle: "Épico" }) }))

import type { MetricsContext } from "@/features/agent-metrics/server/context"
import { syncAgentRuns } from "@/features/agent-metrics/server/sync"
import { prognosticMetrics } from "@/features/prognostic-agent/server/metrics"
import { check, DAY, EPIC, finding, monitorDb, objectId, prognosticDb, report, resetPrognostic } from "../../helpers/prognostic"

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
    expect(evidence?.value).toBeCloseTo((12 / 21) * 100)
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

it("o acompanhamento mostra o que poupou, por que esperou e o resultado das correções", async () => {
    const day = (id: string, change: Record<string, unknown>) => monitorDb.days.create({ _id: id, checks: 0, started: 0, failures: 0, waits: {}, ...change })
    await day("2026-12-20", { checks: 4, started: 1, failures: 1, waits: { evidence: 2, budget: 1 } })
    await day("2026-12-21", { checks: 1, waits: { evidence: 1 } })
    await day("2026-11-01", { checks: 9, waits: { quota: 9 } })
    prognosticDb.runs.docs.length = 0
    const finishedAt = new Date("2026-12-21T12:00:00.000Z")
    const run = { startedAt: new Date(finishedAt.getTime() - 120_000), finishedAt }
    await add({ ...run, cost: { effectiveUsd: 0.4 }, comparisons: [{ result: "resolved" }, { result: "regression" }] })
    await add({ ...run, comparisons: [{ result: "inconclusive" }] })

    const range = { from: new Date("2026-12-20T03:00:00.000Z"), to: new Date("2026-12-22T02:59:59.000Z") }
    const part = await prognosticMetrics({ range, mode: "day", bucket: { mode: "day", from: range.from.getTime(), to: range.to.getTime() } } as unknown as MetricsContext)
    const values = Object.fromEntries(part.kpis.map(({ id, value }) => [id, value]))
    // Custo desconhecido fica fora da média, nunca como zero.
    expect(values).toMatchObject({ monitorChecks: 5, monitorSaved: 4, monitorFailures: 1, cycleCost: 0.4, cycleDuration: 2, resolved: 1, regressions: 1 })
    expect(part.bars.find(({ id }) => id === "waits")?.items.map(({ key, value }) => [key, value])).toEqual([["evidence", 3], ["budget", 1]])
    expect(part.bars.find(({ id }) => id === "comparisons")?.items.map(({ key }) => key)).toEqual(["regression", "resolved", "inconclusive"])
})
