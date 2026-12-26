import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { MemoryModel } from "../../helpers/memory-model"

const mocks = vi.hoisted(() => ({
    workbenches: null as unknown as MemoryModel,
    refinements: null as unknown as MemoryModel,
    attention: null as unknown as MemoryModel,
    devices: [] as string[],
    send: vi.fn(),
    viewing: null as { workbenchId: string; windowId: string; at: Date } | null,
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
    pushViewing: async () => mocks.viewing,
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
    mocks.viewing = null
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
        expect(mocks.send).toHaveBeenCalledWith("d1", expect.objectContaining({ key: "form:q1" }), expect.any(Function))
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

    it("erro ao preparar o envio também conta tentativa e para no limite", async () => {
        mocks.send.mockRejectedValue(new Error("segredo ilegível"))
        const id = await workbench()
        for (let round = 0; round < 8; round++) await observeWorkbench(id)
        expect(mocks.send).toHaveBeenCalledTimes(5)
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

    it("reinício com um envio em andamento não repete para quem já recebeu", async () => {
        mocks.devices = ["d1", "d2"]
        mocks.send.mockImplementation((device: string) => (device === "d1" ? Promise.resolve("sent") : new Promise(() => undefined)))
        const id = await workbench()
        void observeWorkbench(id)
        await vi.waitFor(() => expect(Object.keys((record(id)?.delivery as { devices: object }).devices)).toEqual(["d2"]))

        // O processo novo não conhece a observação que ficou presa.
        delete (globalThis as Record<symbol, unknown>)[Symbol.for("opex.workbench-attention-running")]
        mocks.send.mockReset().mockResolvedValue("sent")
        await observeAllWorkbenches()
        expect(mocks.send.mock.calls.map(([device]) => device)).toEqual(["d2"])
        expect(record(id)?.delivery).toBeNull()
    })

    it("queda entre o aceite e o registro reenvia com a mesma chave, que o service worker reconhece", async () => {
        const id = await workbench()
        const updateOne = mocks.attention.updateOne
        const spy = vi.spyOn(mocks.attention, "updateOne").mockImplementation(async (filter, update, options) => {
            if ("$unset" in update) throw new Error("banco fora do ar")
            return updateOne(filter, update, options)
        })
        await observeWorkbench(id)
        spy.mockRestore()
        await observeWorkbench(id)
        expect(mocks.send).toHaveBeenCalledTimes(2)
        expect(mocks.send.mock.calls[1]![1]).toEqual(mocks.send.mock.calls[0]![1])
    })

    it("confere a espera logo antes do envio: resposta dada depois da leitura cancela o aviso", async () => {
        const answers: boolean[] = []
        const id = await workbench({ stage: "preview" })
        mocks.send.mockImplementation(async (_: string, __: unknown, stillValid: () => Promise<boolean>) => {
            answers.push(await stillValid())
            await change(id, { stage: "pr_opening", runState: "running" })
            mocks.live.add(id)
            answers.push(await stillValid())
            return "stale"
        })
        await observeWorkbench(id)
        expect(answers).toEqual([true, false])
        expect(record(id)?.delivery).toBeNull()
    })

    it("pedido novo não apaga o que um dispositivo ainda não recebeu", async () => {
        mocks.send.mockResolvedValue("retry")
        const id = await workbench({ stage: "implementing", runState: "running", pendingForms: [{ id: "f1" }] })
        mocks.live.add(id)
        await observeWorkbench(id)
        await change(id, { pendingForms: [{ id: "f1" }, { id: "f2" }] })
        await observeWorkbench(id)
        await change(id, { pendingForms: [{ id: "f1" }] })
        const valid: boolean[] = []
        mocks.send.mockImplementation(async (_: string, __: unknown, stillValid: () => Promise<boolean>) => {
            valid.push(await stillValid())
            return "sent"
        })
        await observeWorkbench(id)
        expect(valid).toEqual([true])
    })

    it("dispositivo que precisa mostrar todo push: com a mesa em foco, nada é enviado", async () => {
        vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] })
        const id = await workbench()
        mocks.viewing = { workbenchId: id, windowId: "j1", at: new Date(Date.now() - 10_000) }
        // A última confirmação é de antes do pedido: aguarda a próxima.
        await observeWorkbench(id)
        expect(mocks.send).not.toHaveBeenCalled()
        expect(record(id)?.delivery).toBeTruthy()

        vi.setSystemTime(Date.now() + 5_000)
        mocks.viewing.at = new Date()
        await observeWorkbench(id)
        expect(mocks.send).not.toHaveBeenCalled()
        expect(record(id)?.delivery).toBeNull()
    })

    it("a mesa em foco que parou de confirmar recebe o aviso quando a marca vence", async () => {
        vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] })
        const id = await workbench()
        mocks.viewing = { workbenchId: id, windowId: "j1", at: new Date(Date.now() - 10_000) }
        await observeWorkbench(id)
        vi.setSystemTime(Date.now() + 31_000)
        await observeWorkbench(id)
        expect(mocks.send).toHaveBeenCalledTimes(1)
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
