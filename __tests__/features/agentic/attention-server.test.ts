import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { MemoryModel } from "../../helpers/memory-model"

const mocks = vi.hoisted(() => ({
    workbenches: null as unknown as MemoryModel,
    refinements: null as unknown as MemoryModel,
    attention: null as unknown as MemoryModel,
    devices: [] as string[],
    send: vi.fn(),
    preview: false,
    live: new Set<string>(),
    sweep: vi.fn(async () => undefined),
}))

vi.mock("@/lib/db", () => ({ dbConnect: vi.fn() }))
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), info: vi.fn() }, loggerFor: () => ({ warn: vi.fn(), info: vi.fn() }) }))
vi.mock("@/lib/instance", () => ({ isPreviewInstance: () => mocks.preview, INSTANCE_ID: "este" }))
vi.mock("@/lib/db/models/Agentic", async () => ({ AgenticWorkbench: (mocks.workbenches = (await import("../../helpers/memory-model")).memoryModel()) }))
vi.mock("@/lib/db/models/Refinement", async () => ({ TaskRefinement: (mocks.refinements = (await import("../../helpers/memory-model")).memoryModel()) }))
vi.mock("@/lib/db/models/Push", async () => ({ WorkbenchAttention: (mocks.attention = (await import("../../helpers/memory-model")).memoryModel()) }))
vi.mock("@/features/agentic/server/dto", () => ({ asStage: (value: string) => value, asRunState: (value: string) => value }))
vi.mock("@/features/agentic/server/hub", () => ({ isWorkbenchActive: (id: string) => mocks.live.has(id) }))
vi.mock("@/features/agentic/server/restart-state", () => ({ waitRestartSweep: mocks.sweep, runObserver: () => ({ id: "este", preview: mocks.preview }) }))
vi.mock("@/features/push/server/subscriptions", () => ({
    pushDeviceIds: async () => [...mocks.devices],
    sendToDevice: mocks.send,
    workbenchPushPayload: (workbench: { id: string }, attention: { key: string; reason: string }) => ({ workbenchId: workbench.id, key: attention.key, body: attention.reason }),
}))

import { forgetWorkbenchAttention, observeAllWorkbenches, observeWorkbench } from "@/features/agentic/server/attention"
import { ATTENTION_MAX_WAIT_MS, ATTENTION_SETTLE_MS, scheduleAttention } from "@/features/agentic/server/attention-schedule"

const OLD = new Date(Date.now() - 60 * 60_000)

async function workbench(overrides: Record<string, unknown> = {}): Promise<string> {
    const doc = await mocks.workbenches.create({ taskId: "t1", taskCode: "OPE-1", taskTitle: "Tarefa", stage: "plan_review", runState: "idle", pendingPermissions: [], pendingForms: [], turnStartedAt: OLD, updatedAt: OLD, ...overrides })
    return String(doc._id)
}
const change = (id: string, set: Record<string, unknown>) => mocks.workbenches.updateOne({ _id: id }, { $set: set })
const record = (id: string) => mocks.attention.docs.find((doc) => doc._id === id)

beforeEach(() => {
    vi.stubEnv("NODE_ENV", "production")
    for (const model of [mocks.workbenches, mocks.refinements, mocks.attention]) model.docs.length = 0
    mocks.devices = ["d1"]
    mocks.preview = false
    mocks.live.clear()
    mocks.sweep.mockClear()
    mocks.send.mockReset().mockResolvedValue("sent")
})
afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
})

describe("observeWorkbench", () => {
    it("avisa todos os dispositivos uma vez por pedido, mesmo com observações concorrentes e repetidas", async () => {
        mocks.devices = ["d1", "d2"]
        const id = await workbench()
        await Promise.all([observeWorkbench(id), observeWorkbench(id)])
        await observeWorkbench(id)
        expect(mocks.send.mock.calls.map(([device]) => device)).toEqual(["d1", "d2"])
        expect(record(id)?.delivery).toBeNull()

        // Nova rodada do plano: pedido novo.
        await change(id, { turnStartedAt: new Date() })
        await observeWorkbench(id)
        expect(mocks.send).toHaveBeenCalledTimes(4)
    })

    it("responder uma de duas perguntas não avisa de novo; uma pergunta nova avisa", async () => {
        const id = await workbench({ stage: "implementing", runState: "running", pendingForms: [{ id: "f1" }, { id: "f2" }] })
        mocks.live.add(id)
        await observeWorkbench(id)
        expect(mocks.send).toHaveBeenCalledTimes(1)
        await change(id, { pendingForms: [{ id: "f2" }] })
        await observeWorkbench(id)
        expect(mocks.send).toHaveBeenCalledTimes(1)
        await change(id, { pendingForms: [{ id: "f2" }, { id: "f3" }] })
        await observeWorkbench(id)
        expect(mocks.send).toHaveBeenCalledTimes(2)
    })

    it("sem dispositivo ativo, registra o pedido: ativar depois não dispara avisos antigos", async () => {
        mocks.devices = []
        const id = await workbench()
        await observeWorkbench(id)
        mocks.devices = ["d1"]
        await observeWorkbench(id)
        expect(mocks.send).not.toHaveBeenCalled()
    })

    it("lê as perguntas do refinamento e nunca altera a mesa", async () => {
        const id = await workbench({ stage: "refining" })
        await mocks.refinements.create({ taskId: "t1", runState: "idle", pendingForms: [{ id: "q1" }], pendingPermissions: [], turnStartedAt: OLD, resolved: false, closedAt: null })
        const before = structuredClone(mocks.workbenches.docs)
        await observeWorkbench(id)
        expect(mocks.send).toHaveBeenCalledWith("d1", expect.objectContaining({ key: "form:q1" }))
        expect(mocks.workbenches.docs).toEqual(before)
    })

    it("falha passageira tenta de novo na rotina, só no dispositivo que falhou, até 5 vezes", async () => {
        mocks.devices = ["d1", "d2"]
        mocks.send.mockImplementation(async (device: string) => (device === "d2" ? "retry" : "sent"))
        const id = await workbench()
        await observeWorkbench(id)
        for (let round = 0; round < 8; round++) await observeAllWorkbenches()
        expect(mocks.send.mock.calls.filter(([device]) => device === "d1")).toHaveLength(1)
        expect(mocks.send.mock.calls.filter(([device]) => device === "d2")).toHaveLength(5)
        expect(record(id)?.delivery).toBeNull()
    })

    it("descarta a entrega pendente quando a mesa deixa de esperar", async () => {
        mocks.send.mockResolvedValue("retry")
        const id = await workbench()
        await observeWorkbench(id)
        expect(record(id)?.delivery).toBeTruthy()
        await change(id, { stage: "implementing", runState: "running" })
        mocks.live.add(id)
        await observeWorkbench(id)
        expect(mocks.send).toHaveBeenCalledTimes(1)
        expect(record(id)?.delivery).toBeNull()
    })

    it("mesa excluída durante a reserva não deixa registro nem envia", async () => {
        const id = await workbench()
        const updateOne = mocks.attention.updateOne
        const spy = vi.spyOn(mocks.attention, "updateOne").mockImplementation(async (filter, update, options) => {
            // A exclusão termina logo antes da primeira gravação da reserva.
            if (mocks.workbenches.docs.length) {
                mocks.workbenches.docs.length = 0
                await forgetWorkbenchAttention([id])
            }
            return updateOne(filter, update, options)
        })
        await observeWorkbench(id)
        spy.mockRestore()
        expect(record(id)).toBeUndefined()
        expect(mocks.send).not.toHaveBeenCalled()
    })
})

describe("agenda", () => {
    it("espera 5 s sem mudanças e descarta o estado de passagem", async () => {
        const id = await workbench({ stage: "spec_ready" })
        vi.useFakeTimers()
        scheduleAttention(id)
        await vi.advanceTimersByTimeAsync(ATTENTION_SETTLE_MS - 1000)
        await change(id, { stage: "planning", runState: "running" })
        mocks.live.add(id)
        scheduleAttention(id)
        await vi.advanceTimersByTimeAsync(ATTENTION_SETTLE_MS - 1000)
        expect(mocks.sweep).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(1000)
        vi.useRealTimers()
        await vi.waitFor(() => expect(mocks.sweep).toHaveBeenCalledTimes(1))
        expect(mocks.send).not.toHaveBeenCalled()
    })

    it("mudanças seguidas não adiam a observação para sempre", async () => {
        const id = await workbench()
        vi.useFakeTimers()
        for (let elapsed = 0; elapsed <= ATTENTION_MAX_WAIT_MS; elapsed += 2_000) {
            scheduleAttention(id)
            await vi.advanceTimersByTimeAsync(2_000)
        }
        vi.useRealTimers()
        await vi.waitFor(() => expect(mocks.send).toHaveBeenCalledTimes(1))
    })

    it("a prévia (mesmo banco) não observa nem envia", async () => {
        mocks.preview = true
        await workbench()
        await observeAllWorkbenches()
        expect(mocks.send).not.toHaveBeenCalled()
        expect(mocks.attention.docs).toHaveLength(0)
    })

    it("a rotina deixa a mesa que acabou de mudar para depois e ignora a concluída", async () => {
        const recent = await workbench({ updatedAt: new Date() })
        const done = await workbench({ stage: "done" })
        await observeAllWorkbenches()
        expect(record(recent)).toBeUndefined()
        expect(record(done)).toBeUndefined()
    })
})
