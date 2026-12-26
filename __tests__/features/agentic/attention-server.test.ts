import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { MemoryModel } from "../../helpers/memory-model"

const mocks = vi.hoisted(() => ({
    workbenches: null as unknown as MemoryModel,
    refinements: null as unknown as MemoryModel,
    attention: null as unknown as MemoryModel,
    devices: [] as string[],
    listDevices: vi.fn(),
    send: vi.fn(),
    viewing: null as { workbenchId: string | null; at: Date; seenAt: Date | null } | null,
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
    pushDeviceIds: () => mocks.listDevices(),
    pushViewing: async () => mocks.viewing,
    sendToDevice: mocks.send,
    workbenchPushPayload: (workbench: { id: string }, requests: { key: string; reason: string }[]) => ({ workbenchId: workbench.id, keys: requests.map((request) => request.key), body: requests[0]!.reason }),
}))

import { forgetWorkbenchAttention, observeAllWorkbenches, observeWorkbench } from "@/features/agentic/server/attention"
import { ATTENTION_MAX_WAIT_MS, ATTENTION_SETTLE_MS, isAttentionScheduled, scheduleAttention } from "@/features/agentic/server/attention-schedule"

const OLD = new Date(Date.now() - 60 * 60_000)

async function workbench(overrides: Record<string, unknown> = {}): Promise<string> {
    const doc = await mocks.workbenches.create({ taskId: "t1", taskCode: "OPE-1", taskTitle: "Tarefa", stage: "plan_review", runState: "idle", pendingPermissions: [], pendingForms: [], turnStartedAt: OLD, updatedAt: OLD, ...overrides })
    return String(doc._id)
}
/** O envio é aceito e o processo cai antes de gravar o resultado. */
async function crashAfterSending(id: string): Promise<void> {
    const updateOne = mocks.attention.updateOne
    const spy = vi.spyOn(mocks.attention, "updateOne").mockImplementation(async (filter, update, options) => {
        if ("$unset" in update) throw new Error("banco fora do ar")
        return updateOne(filter, update, options)
    })
    await observeWorkbench(id)
    spy.mockRestore()
}
const change = (id: string, set: Record<string, unknown>) => mocks.workbenches.updateOne({ _id: id }, { $set: set })
type Payload = { keys: string[]; body: string }
type Compose = () => Promise<Payload | null>
type Mark = () => Promise<void>
/** Envio que monta o conteúdo, como o real, e guarda o que foi entregue. */
const delivered: { device: string; keys: string[]; body: string }[] = []
const deliverAll = async (device: string, compose: Compose, mark?: Mark) => {
    let payload = await compose()
    if (payload && mark) {
        await mark()
        payload = await compose()
    }
    if (!payload) return "stale"
    delivered.push({ device, keys: payload.keys, body: payload.body })
    return "sent"
}
/** Safari: registra que o envio não pode ser refeito, e relê a mesa antes de ele sair. */
const visibleOnly = (device: string, compose: Compose, mark: Mark) => deliverAll(device, compose, mark)
const record = (id: string) => mocks.attention.docs.find((doc) => doc._id === id)

beforeEach(() => {
    vi.stubEnv("NODE_ENV", "production")
    for (const model of [mocks.workbenches, mocks.refinements, mocks.attention]) model.docs.length = 0
    mocks.devices = ["d1"]
    mocks.listDevices.mockReset().mockImplementation(async () => [...mocks.devices])
    mocks.preview = false
    mocks.viewing = null
    mocks.live.clear()
    mocks.sweep.mockClear()
    delivered.length = 0
    mocks.send.mockReset().mockImplementation((device: string, compose: Compose) => deliverAll(device, compose))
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
        expect(delivered).toEqual([{ device: "d1", keys: ["form:q1"], body: "Aguardando você responder uma pergunta" }])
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

    it("queda entre o aceite e o registro reenvia os mesmos pedidos, que o service worker reconhece", async () => {
        const id = await workbench()
        await crashAfterSending(id)
        await observeWorkbench(id)
        expect(delivered).toHaveLength(2)
        expect(delivered[1]).toEqual(delivered[0])
    })

    it("onde todo push precisa aparecer, a mesma queda não reenvia: o aviso pode já ter sido dispensado", async () => {
        mocks.send.mockImplementation(visibleOnly)
        const id = await workbench()
        const before = structuredClone(mocks.workbenches.docs)
        await crashAfterSending(id)
        expect(record(id)?.delivery).toMatchObject({ devices: { d1: { sending: true } } })
        expect(mocks.workbenches.docs).toEqual(before)
        for (let round = 0; round < 3; round++) await observeWorkbench(id)
        expect(delivered).toHaveLength(1)
        expect(record(id)?.delivery).toBeNull()
    })

    it("depois dessa queda, um pedido novo avisa sem trazer de volta o que talvez já apareceu", async () => {
        mocks.send.mockImplementation(visibleOnly)
        const id = await workbench({ stage: "implementing", runState: "running", pendingPermissions: [{ id: "p1" }] })
        mocks.live.add(id)
        await crashAfterSending(id)
        await change(id, { pendingForms: [{ id: "f1" }] })
        await observeWorkbench(id)
        expect(delivered.map(({ keys, body }) => [keys, body])).toEqual([
            [["permission:p1"], "Aguardando você permitir uma ação"],
            [["form:f1"], "Aguardando você responder uma pergunta"],
        ])
    })

    it("onde todo push precisa aparecer, a falha que com certeza não entregou ainda tenta de novo", async () => {
        const id = await workbench()
        mocks.send.mockImplementationOnce(async (_: string, compose: Compose, mark: Mark) => {
            await compose()
            await mark()
            return "retry"
        })
        await observeWorkbench(id)
        await observeWorkbench(id)
        expect(delivered).toHaveLength(1)
    })

    it("sem certeza da entrega, encerra em vez de repetir", async () => {
        const id = await workbench()
        mocks.send.mockResolvedValue("unknown")
        await observeWorkbench(id)
        await observeWorkbench(id)
        expect(mocks.send).toHaveBeenCalledTimes(1)
    })

    it("confere a espera logo antes do envio: resposta dada depois da leitura cancela o aviso", async () => {
        const id = await workbench({ stage: "preview" })
        mocks.send.mockImplementation(async (device: string, compose: Compose) => {
            await change(id, { stage: "pr_opening", runState: "running" })
            mocks.live.add(id)
            return deliverAll(device, compose)
        })
        await observeWorkbench(id)
        expect(mocks.send).toHaveBeenCalledTimes(1)
        expect(delivered).toEqual([])
        expect(record(id)?.delivery).toBeNull()
    })

    it("a nova tentativa leva o motivo do que segue aberto, não o do pedido já resolvido", async () => {
        const id = await workbench({ stage: "implementing", runState: "running", pendingForms: [{ id: "f1" }] })
        mocks.live.add(id)
        mocks.send.mockResolvedValue("retry")
        await observeWorkbench(id)
        await change(id, { pendingPermissions: [{ id: "p1" }] })
        await observeWorkbench(id)
        // A permissão é concedida em outro dispositivo antes da nova tentativa.
        await change(id, { pendingPermissions: [] })
        mocks.send.mockImplementation((device: string, compose: Compose) => deliverAll(device, compose))
        await observeWorkbench(id)
        expect(delivered).toEqual([{ device: "d1", keys: ["form:f1"], body: "Aguardando você responder uma pergunta" }])
    })

    it("a pergunta que chega com uma permissão já avisada leva o motivo dela", async () => {
        const id = await workbench({ stage: "implementing", runState: "running", pendingPermissions: [{ id: "p1" }] })
        mocks.live.add(id)
        await observeWorkbench(id)
        await change(id, { pendingForms: [{ id: "f1" }] })
        await observeWorkbench(id)
        expect(delivered.at(-1)).toMatchObject({ keys: ["form:f1"], body: "Aguardando você responder uma pergunta" })
    })

    it("dispositivo que precisa mostrar todo push: com a mesa em foco, nada é enviado", async () => {
        vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] })
        const id = await workbench()
        const before = new Date(Date.now() - 10_000)
        mocks.viewing = { workbenchId: id, at: before, seenAt: before }
        // A última confirmação é de antes do pedido: aguarda a próxima.
        await observeWorkbench(id)
        expect(mocks.send).not.toHaveBeenCalled()
        expect(record(id)?.delivery).toBeTruthy()

        vi.setSystemTime(Date.now() + 5_000)
        mocks.viewing = { workbenchId: id, at: new Date(), seenAt: new Date() }
        await observeWorkbench(id)
        expect(mocks.send).not.toHaveBeenCalled()
        expect(record(id)?.delivery).toBeNull()
    })

    it.each([
        ["visto antes do pedido", -2_000],
        ["sem instante conhecido", null],
    ])("relato de foco que chega depois da reserva, mas %s, não encerra a entrega", async (_, seen) => {
        vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] })
        const id = await workbench()
        const old = new Date(Date.now() - 10_000)
        mocks.viewing = { workbenchId: id, at: old, seenAt: old }
        const reservedAt = Date.now()
        await observeWorkbench(id)

        // O relato atrasou na rede: chega agora, com o app já em segundo plano.
        vi.setSystemTime(reservedAt + 5_000)
        mocks.viewing = { workbenchId: id, at: new Date(), seenAt: seen === null ? null : new Date(reservedAt + seen) }
        await observeWorkbench(id)
        expect(mocks.send).not.toHaveBeenCalled()
        expect(record(id)?.delivery).toBeTruthy()

        // A saída chega em seguida, e o aviso sai.
        mocks.viewing = { workbenchId: null, at: new Date(), seenAt: null }
        await observeWorkbench(id)
        expect(delivered).toHaveLength(1)
    })

    it("a mesa em foco que parou de confirmar recebe o aviso quando a marca vence", async () => {
        vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] })
        const id = await workbench()
        const before = new Date(Date.now() - 10_000)
        mocks.viewing = { workbenchId: id, at: before, seenAt: before }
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

describe("gravação que chega ao banco depois do prazo, com um pedido novo já reservado", () => {
    /** Prende a operação até o teste soltá-la; `held` diz se ela já começou. */
    function gate() {
        let release = () => {}
        const opened = new Promise<void>((resolve) => (release = resolve))
        const state = { held: false, release, wait: () => ((state.held = true), opened) }
        return state
    }
    /** A observação presa vence o prazo do banco (2 s) e termina. */
    async function expire(observing: Promise<unknown>, held: () => boolean): Promise<void> {
        await vi.waitFor(() => expect(held()).toBe(true))
        await vi.advanceTimersByTimeAsync(2_000)
        await observing
    }
    const ask = (id: string, form: string) => change(id, { pendingForms: [{ id: form }] })
    const delivery = (id: string) => record(id)?.delivery as { key: string } | null

    let id: string
    beforeEach(async () => {
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
        id = await workbench({ stage: "implementing", runState: "running", pendingForms: [{ id: "a" }] })
        mocks.live.add(id)
        // O serviço de entrega pede nova tentativa (503).
        mocks.send.mockResolvedValue("retry")
    })
    afterEach(() => {
        vi.clearAllTimers()
        delete (globalThis as unknown as Record<symbol, unknown>)[Symbol.for("opex.workbench-attention")]
    })

    it("a limpeza do pedido respondido não apaga a entrega do novo, que a rotina faz", async () => {
        await observeWorkbench(id)
        expect(delivery(id)?.key).toBe("form:a")

        await change(id, { pendingForms: [] })
        const updateOne = mocks.attention.updateOne
        const late = gate()
        const spy = vi.spyOn(mocks.attention, "updateOne").mockImplementationOnce((...args) => late.wait().then(() => updateOne(...args)))
        await expire(observeWorkbench(id).catch(() => undefined), () => late.held)
        await ask(id, "b")
        await observeWorkbench(id)
        late.release()
        await spy.mock.results[0]!.value
        spy.mockRestore()
        expect(delivery(id)?.key).toBe("form:b")

        mocks.send.mockImplementation((device: string, compose: Compose) => deliverAll(device, compose))
        await observeAllWorkbenches()
        expect(delivered.map((item) => item.keys)).toEqual([["form:b"]])
        expect(delivery(id)).toBeNull()
    })

    it.each([
        ["sem registro anterior", false],
        ["com um registro anterior", true],
    ])("a reserva do pedido respondido, %s, não sobrescreve a do novo, e a mesa é observada de novo", async (_, previous) => {
        if (previous) {
            await ask(id, "antigo")
            mocks.send.mockResolvedValueOnce("sent")
            await observeWorkbench(id)
            await ask(id, "a")
        }
        const late = gate()
        mocks.listDevices.mockImplementationOnce(() => late.wait().then(() => ["d1"]))
        await expire(observeWorkbench(id).catch(() => undefined), () => late.held)
        await ask(id, "b")
        await observeWorkbench(id)
        expect(delivery(id)?.key).toBe("form:b")
        expect(isAttentionScheduled(id)).toBe(false)
        late.release()
        await vi.waitFor(() => expect(isAttentionScheduled(id)).toBe(true))
        expect(delivery(id)?.key).toBe("form:b")
        expect(record(id)?.keys).not.toContain("form:a")

        mocks.send.mockImplementation((device: string, compose: Compose) => deliverAll(device, compose))
        await vi.advanceTimersByTimeAsync(ATTENTION_SETTLE_MS)
        await vi.waitFor(() => expect(delivered.map((item) => item.keys)).toEqual([["form:b"]]))
        await vi.waitFor(() => expect(delivery(id)).toBeNull())
    })

    it("a reserva não devolve ao dispositivo o que ele recebeu enquanto ela esperava", async () => {
        await observeWorkbench(id)
        // Outra pergunta chega; a reserva dela fica presa com a entrega da primeira ainda por fazer.
        await change(id, { pendingForms: [{ id: "a" }, { id: "b" }] })
        const late = gate()
        mocks.listDevices.mockImplementationOnce(() => late.wait().then(() => ["d1"]))
        await expire(observeWorkbench(id).catch(() => undefined), () => late.held)
        // Respondida a nova, a primeira é entregue.
        await ask(id, "a")
        mocks.send.mockImplementation((device: string, compose: Compose) => deliverAll(device, compose))
        await observeWorkbench(id)
        late.release()
        await vi.waitFor(() => expect(isAttentionScheduled(id)).toBe(true))
        await observeWorkbench(id)
        expect(delivered.map((item) => item.keys)).toEqual([["form:a"]])
        expect(delivery(id)).toBeNull()
    })
})

describe("memória do processo", () => {
    it("mesa observada, avisada e excluída não deixa nada guardado", async () => {
        // Sobras dos casos que simulam a queda do processo.
        for (const key of ["opex.workbench-attention", "opex.workbench-attention-running"]) delete (globalThis as unknown as Record<symbol, unknown>)[Symbol.for(key)]
        vi.useFakeTimers()
        const ids = [await workbench(), await workbench({ stage: "done" })]
        for (const id of ids) scheduleAttention(id)
        await vi.advanceTimersByTimeAsync(ATTENTION_SETTLE_MS)
        vi.useRealTimers()
        await vi.waitFor(() => expect(mocks.send).toHaveBeenCalledTimes(1))
        await vi.waitFor(() => expect(record(ids[0]!)?.delivery).toBeNull())
        await forgetWorkbenchAttention(ids)

        const kept = Object.getOwnPropertySymbols(globalThis)
            .filter((key) => /^opex\.workbench-attention/.test(key.description ?? ""))
            .flatMap((key) => {
                const value = (globalThis as unknown as Record<symbol, unknown>)[key]
                return value instanceof Map ? [value] : Object.values(value as object)
            }) as { size: number }[]
        expect(kept.length).toBeGreaterThan(0)
        await vi.waitFor(() => expect(kept.map((item) => item.size)).toEqual(kept.map(() => 0)))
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
