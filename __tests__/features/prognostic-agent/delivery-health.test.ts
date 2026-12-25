import { beforeEach, describe, expect, it, vi } from "vitest"
import type { MemoryModel } from "../../helpers/memory-model"

/** Saúde das entregas para o grafo e para a aba Saúde (OPE-278), com relógio controlado. */

const mocks = vi.hoisted(() => ({ tasks: null as unknown as MemoryModel, deliveries: [] as unknown[] }))

vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(), recordAudit: vi.fn(), AcaoAuditoria: { CRIAR: "CRIAR", ATUALIZAR: "ATUALIZAR" } }))
vi.mock("@/lib/pusher/channels", () => ({ publishAppEvent: vi.fn() }))
vi.mock("@/features/prognostic-agent/server/scope", () => ({ loadEpicScope: async () => ({ deliveries: mocks.deliveries }), loadEpicRef: async () => ({}), loadLineage: async () => new Map() }))
vi.mock("@/features/epics/server/states", () => ({ loadNodeStates: async () => new Map() }))
vi.mock("@/lib/db/models/DevTask", async () => {
    mocks.tasks = (await import("../../helpers/memory-model")).memoryModel()
    return { DevTask: mocks.tasks }
})

import { currentHealth, isExpired } from "@/features/prognostic-agent/logic/health"
import { loadEvolution } from "@/features/prognostic-agent/server/evolution"
import { getDeliveryHealth, getEpicHealth } from "@/features/prognostic-agent/server/health"
import { check, DAY, delivery, EPIC, fact, finding, objectId, prognosticDb, proposalInput, report, resetPrognostic, T1, T2 } from "../../helpers/prognostic"

const NOW = Date.parse("2026-12-24T12:00:00Z")
const at = (days: number) => new Date(NOW + days * DAY)
const R1 = objectId(21)
const R2 = objectId(22)

const run = (id: string, change: Record<string, unknown> = {}) =>
    prognosticDb.runs.create({
        _id: id,
        epicId: EPIC,
        activeEpicId: null,
        status: "completed",
        stage: "validating",
        message: null,
        config: { settings: { engine: "opex" }, modelLabel: "Modelo" },
        window: { from: at(-9), to: at(-2) },
        scope: { whole: false, deliveries: [delivery()] },
        checks: [check()],
        report: report([finding(), finding({ id: "A2", taskId: null, code: null, title: "Só do épico" })]),
        health: [{ taskId: T1, state: "problem", reason: "Erros ao abrir a lista" }],
        proposals: [],
        createdAt: at(-1),
        finishedAt: at(-1),
        ...change,
    })
const saved = (state: string, windowTo: Date, runId = R1) => prognosticDb.health.create({ epicId: EPIC, taskId: T1, result: { state, reason: "Motivo", runId, at: windowTo, windowTo }, lastAttempt: null })
const propose = (id: string, change: Record<string, unknown> = {}) => {
    const { findings: _findings, ...content } = proposalInput()
    return prognosticDb.proposals.create({ _id: id, epicId: EPIC, runId: R1, fingerprint: id, status: "open", taskId: T1, code: "OPE-1", findings: ["A1"], seenIn: [], latest: null, edit: null, decision: null, operationKey: null, createdTaskId: null, origin: null, releasedAt: null, createdAt: at(-1), ...content, ...change })
}

beforeEach(() => {
    resetPrognostic()
    mocks.tasks.docs.length = 0
    mocks.deliveries = [delivery({ publishedAt: at(-60).toISOString(), lastPublishedAt: at(-60).toISOString() }), delivery({ taskId: T2, code: "OPE-2", title: "Filtros", publishedAt: null, lastPublishedAt: null })]
})

describe("validade", () => {
    const facts = (state: "stable" | "problem", windowTo: Date) => ({ taskId: T1, code: "OPE-1", title: "Lista", published: true, lastPublishedAt: at(-400).toISOString(), result: { state, reason: "Motivo", runId: R1, at: windowTo.toISOString(), windowTo: windowTo.toISOString() }, lastAttempt: null })

    it("estável vence 30 dias depois do período; no limite ainda vale, e o último resultado continua visível", () => {
        expect(currentHealth(facts("stable", at(-30)), NOW)).toMatchObject({ state: "stable", result: { expired: false } })
        const expired = currentHealth(facts("stable", new Date(NOW - 30 * DAY - 1)), NOW)
        expect(expired).toMatchObject({ state: "waiting", result: { state: "stable", expired: true } })
        expect(expired.reason).toContain("mais de 30 dias")
    })

    it("problema não vence sozinho: o tempo não prova que ele acabou", () => {
        expect(isExpired({ state: "problem", windowTo: at(-300).toISOString() }, NOW)).toBe(false)
        expect(currentHealth(facts("problem", at(-300)), NOW).state).toBe("problem")
    })
})

describe("saúde do épico", () => {
    it("traz a cobertura e a confiança do resultado, e a entrega sem publicação fica como não avaliada", async () => {
        await run(R1)
        await saved("problem", at(-2))
        const [first, second] = await getEpicHealth(EPIC, NOW)
        expect(first).toMatchObject({ state: "problem", confidence: "high", coverage: { state: "ok", ratio: 1 } })
        expect(second).toMatchObject({ taskId: T2, state: "not_evaluated", confidence: null, coverage: null })
    })
})

describe("aba Saúde", () => {
    it("traz achados e indicadores da entrega com a evidência, propostas e histórico", async () => {
        await run(R1)
        await saved("problem", at(-2))
        await prognosticDb.evidence.create({ ...fact(), runId: R1, seq: 1, collectedAt: at(-1) })
        await propose(objectId(31))
        const data = await getDeliveryHealth(EPIC, T1, NOW)
        expect(data.findings.map(({ finding: item, facts }) => [item.id, facts.map(({ id }) => id)])).toEqual([["A1", ["F1"]]])
        expect(data.indicators.map(({ id }) => id)).toEqual(["F1"])
        expect(data.proposals.map(({ id, status }) => [id, status])).toEqual([[objectId(31), "open"]])
        expect(data.history).toMatchObject([{ runId: R1, state: "problem" }])
    })

    it("achado sem vínculo comprovado só aparece no épico, nunca na entrega", async () => {
        await run(R1)
        await saved("problem", at(-2))
        expect((await getDeliveryHealth(EPIC, T1, NOW)).findings.map(({ finding: item }) => item.title)).not.toContain("Só do épico")
        const epic = await getDeliveryHealth(EPIC, EPIC, NOW)
        expect(epic.health).toBeNull()
        expect(epic.findings.map(({ finding: item }) => item.title)).toEqual(["Só do épico"])
    })

    it("tentativa que falhou depois fica no histórico sem trocar os achados do resultado em vigor", async () => {
        await run(R1)
        await run(R2, { status: "failed", message: "O provedor não respondeu.", report: null, health: [], createdAt: at(0), finishedAt: at(0) })
        await saved("problem", at(-2))
        const data = await getDeliveryHealth(EPIC, T1, NOW)
        expect(data.source?.runId).toBe(R1)
        expect(data.history).toMatchObject([
            { runId: R2, status: "failed", state: null, reason: "O provedor não respondeu." },
            { runId: R1, state: "problem" },
        ])
    })
})

describe("evidência da aba Saúde", () => {
    it("com mais de 20 tentativas depois, os achados continuam sendo os do resultado em vigor", async () => {
        await run(R1, { createdAt: at(-30) })
        for (let index = 0; index < 21; index++) await run(objectId(100 + index), { status: "completed", report: report([finding({ title: "De outra análise" })]), createdAt: at(-20 + index / 2) })
        await saved("problem", at(-2))
        const data = await getDeliveryHealth(EPIC, T1, NOW)
        expect(data.history).toHaveLength(20)
        expect(data.history.map(({ runId }) => runId)).not.toContain(R1)
        expect(data.source?.runId).toBe(R1)
        expect(data.findings.map(({ finding: item }) => item.title)).toEqual([finding().title])
    })

    it("a evidência contrária vem com a medição, mesmo quando ela é do épico e não da entrega", async () => {
        await run(R1, { report: report([finding({ counterEvidence: [{ text: "O volume caiu", facts: ["F9"] }] })]) })
        await saved("problem", at(-2))
        await prognosticDb.evidence.create({ ...fact(), runId: R1, seq: 1, collectedAt: at(-1) })
        await prognosticDb.evidence.create({ ...fact({ id: "F9", key: "F9", taskId: null }), runId: R1, seq: 9, collectedAt: at(-1) })
        const data = await getDeliveryHealth(EPIC, T1, NOW)
        expect(data.indicators.map(({ id }) => id)).toEqual(["F1"])
        expect(data.findings[0]!.facts.map(({ id }) => id)).toEqual(["F1", "F9"])
    })
})

describe("nós do grafo", () => {
    it("só é examinada a entrega que a coleta conferiu; as outras escolhidas ficam à parte", async () => {
        const scope = { whole: true, deliveries: [delivery(), delivery({ taskId: T2 })] }
        const view = async () => (await loadEvolution(EPIC, [T1, T2])).analyses[0]
        await run(R1, { status: "collecting", activeEpicId: EPIC, scope, checks: [] })
        expect(await view()).toMatchObject({ taskIds: [], uncheckedIds: [T1, T2] })
        prognosticDb.runs.docs[0]!.checks = [check()]
        expect(await view()).toMatchObject({ taskIds: [T1], uncheckedIds: [T2] })
    })

    it("tarefa já gravada com a criação pela metade guarda a operação para retomar", async () => {
        await run(R1)
        await propose(objectId(31), { status: "converting", createdTaskId: T2, operationKey: "op" })
        expect((await loadEvolution(EPIC, [T1, T2])).origins).toMatchObject([{ taskId: T2, operationKey: "op" }])
    })

    it("mostra a última encerrada e as que têm proposta ou tarefa; o resto fica no histórico", async () => {
        const [old, last] = [objectId(41), objectId(42)]
        await run(objectId(40), { createdAt: at(-9) })
        await run(old, { createdAt: at(-8) })
        await run(last, { createdAt: at(-1) })
        await propose(objectId(31), { runId: old })
        await propose(objectId(32), { runId: old, status: "accepted", createdTaskId: T2, origin: { runId: old, appVersion: "1", taskId: T1, findings: ["A1"], releases: [] } })
        await propose(objectId(33), { runId: objectId(40), status: "discarded" })
        const view = await loadEvolution(EPIC, [T1, T2])
        expect(view.analyses.map(({ id }) => id)).toEqual([old, last])
        expect(view.proposals).toMatchObject([{ id: objectId(31), analysisKey: `analysis:${old}`, severity: "high" }])
        expect(view.origins).toEqual([{ taskId: T2, analysisKey: `analysis:${old}`, proposalId: objectId(32), findings: 1, operationKey: null }])
    })

    it("proposta reservada cuja tarefa ainda não existe continua como proposta", async () => {
        await run(R1)
        await propose(objectId(31), { status: "converting", createdTaskId: objectId(99), operationKey: "op" })
        const view = await loadEvolution(EPIC, [T1])
        expect(view.origins).toEqual([])
        expect(view.proposals).toMatchObject([{ status: "converting", operationKey: "op" }])
    })
})
