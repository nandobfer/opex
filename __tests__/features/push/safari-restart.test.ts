import { createECDH, randomBytes } from "node:crypto"
// O envio importa a biblioteca sob demanda: carregada aqui, não conta no prazo do primeiro caso.
import "web-push"
import { assertUrlIsSafeToFetch, createGuardedLookup } from "guarded-fetch"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { backWithMemory, memoryModel, type MemoryModel } from "../../helpers/memory-model"
import { localLookup, startPushService } from "../../helpers/push-service"

/** Observador, envio, conexão e modelos da mesa e do refinamento reais, com o serviço de entrega local e as coleções em memória. */

const mocks = vi.hoisted(() => ({
    attention: null as unknown as MemoryModel,
    devices: null as unknown as MemoryModel,
    vapid: null as unknown as MemoryModel,
    check: vi.fn(),
    lookup: vi.fn(),
}))

vi.mock("node:https", async (original) => {
    const actual = await original<typeof import("node:https")>()
    return { ...actual, request: (await import("../../helpers/push-service")).pskRequest(actual.request) }
})
// `spy`, e não uma fábrica: com dois dispositivos ao mesmo tempo, o Vitest entregaria o módulo verdadeiro à segunda importação sob demanda.
vi.mock("guarded-fetch", { spy: true })
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), info: vi.fn() }, loggerFor: () => ({ warn: vi.fn(), info: vi.fn() }) }))
vi.mock("@/lib/instance", () => ({ isPreviewInstance: () => false, INSTANCE_ID: "este" }))
vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(), recordAudit: vi.fn(), AcaoAuditoria: { CRIAR: "CRIAR", EXCLUIR: "EXCLUIR" } }))
vi.mock("@/lib/db/models/Push", async () => {
    const { memoryModel } = await import("../../helpers/memory-model")
    return { WorkbenchAttention: (mocks.attention = memoryModel()), PushVapid: (mocks.vapid = memoryModel()), PushSubscription: (mocks.devices = memoryModel()) }
})
vi.mock("@/features/agentic/server/dto", () => ({ asStage: (value: string) => value, asRunState: (value: string) => value }))
vi.mock("@/features/agentic/server/hub", () => ({ isWorkbenchActive: () => false }))
vi.mock("@/features/agentic/server/restart-state", () => ({ waitRestartSweep: async () => undefined, runObserver: () => ({ id: "este", preview: false }) }))

import { observeWorkbench } from "@/features/agentic/server/attention"
import { registerPushDevice } from "@/features/push/server/subscriptions"
import { AgenticWorkbench } from "@/lib/db/models/Agentic"
import { TaskRefinement } from "@/lib/db/models/Refinement"

const workbenches = memoryModel()
const refinements = memoryModel()
backWithMemory(AgenticWorkbench, workbenches)
backWithMemory(TaskRefinement, refinements)

let service: Awaited<ReturnType<typeof startPushService>>
const STARTED = new Date(Date.now() - 60 * 60_000)
const never = new Promise<never>(() => undefined)

/** Vence o prazo da gravação da marca em curso. */
let expireMark: (() => void) | null = null
/** Os prazos só vencem quando o teste manda: numa máquina lenta, o relógio real desistiria de um envio que o caso espera. */
function controlLimits(): void {
    const schedule = globalThis.setTimeout
    expireMark = null
    vi.spyOn(performance, "now").mockReturnValue(0)
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void, ms?: number, ...args: []) => {
        if (ms !== 2_000) return schedule(run, ms, ...args)
        expireMark = run
        return schedule(() => undefined, 0)
    }) as typeof setTimeout)
}

async function workbench(stage: string, forms: { id: string }[] = []): Promise<string> {
    const run = { runState: "idle", pendingPermissions: [], pendingForms: [], turnStartedAt: STARTED }
    await refinements.create({ taskId: "t1", ...run, updatedAt: STARTED, resolved: stage !== "refining", closedAt: null, ...(stage === "refining" ? { pendingForms: [{ id: "f1" }] } : {}) })
    return String((await workbenches.create({ taskId: "t1", taskCode: "OPE-1", taskTitle: "Tarefa", stage, updatedAt: STARTED, ...run, pendingForms: forms }))._id)
}

/** A memória de um processo não passa para o seguinte. */
function forgetProcess(): void {
    delete (globalThis as unknown as Record<symbol, unknown>)[Symbol.for("opex.workbench-attention-running")]
}

/** O processo cai no instante em que chega a `reached`: a observação em curso nunca termina, e a do processo novo começa do zero. */
async function crashAt(id: string, reached: () => boolean): Promise<void> {
    void observeWorkbench(id)
    await vi.waitFor(() => expect(reached()).toBe(true), { timeout: 4_000 })
    vi.restoreAllMocks()
    controlLimits()
    forgetProcess()
}

const delivery = (id: string) => mocks.attention.docs.find((doc) => doc._id === id)?.delivery
const isMark = (update: Record<string, unknown>) => Object.keys((update.$set as object | undefined) ?? {}).some((path) => path.endsWith(".sending"))
/** De onde vem a espera de cada etapa: o documento lido por último. */
const lastSource = (stage: string) => (stage === "plan_review" ? workbenches : refinements)

/** Intercepta a gravação da marca; as outras seguem. */
function onMark(handle: (write: () => ReturnType<MemoryModel["updateOne"]>) => ReturnType<MemoryModel["updateOne"]>) {
    const updateOne = mocks.attention.updateOne
    vi.spyOn(mocks.attention, "updateOne").mockImplementation((filter, update, options) => (isMark(update) ? handle(() => updateOne(filter, update, options)) : updateOne(filter, update, options)))
}

/** O banco deixa de responder às leituras. */
function hangReads(models: MemoryModel[], onRead?: () => void) {
    return models.map((model) =>
        vi.spyOn(model, "findOne").mockImplementation(() => {
            onRead?.()
            return { lean: () => never } as never
        }),
    )
}

beforeEach(async () => {
    forgetProcess()
    vi.stubEnv("NODE_ENV", "production")
    vi.stubEnv("INTEGRATIONS_ENCRYPTION_KEY", randomBytes(32).toString("base64"))
    for (const model of [workbenches, refinements, mocks.attention, mocks.devices, mocks.vapid]) model.docs.length = 0
    service = await startPushService()
    controlLimits()
    mocks.check.mockReset().mockImplementation(async (url: string) => ({ url: new URL(url) }))
    mocks.lookup.mockReset().mockImplementation(localLookup)
    vi.mocked(assertUrlIsSafeToFetch).mockImplementation(mocks.check)
    vi.mocked(createGuardedLookup).mockImplementation(() => mocks.lookup as never)
    const ecdh = createECDH("prime256v1")
    ecdh.generateKeys()
    await registerPushDevice({ subscription: { endpoint: `https://web.push.apple.com:${service.port}/abc`, keys: { p256dh: ecdh.getPublicKey("base64url"), auth: randomBytes(16).toString("base64url") } } }, "https://opex.test", "dono")
})
afterEach(async () => {
    await service.close()
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
})

describe("reinício durante a entrega ao Safari", () => {
    it.each([
        ["na checagem do endereço", mocks.check],
        ["ao abrir a conexão", mocks.lookup],
    ])("com o DNS pendente %s, nada saiu: o processo novo avisa", async (_, step) => {
        const id = await workbench("plan_review")
        step.mockImplementationOnce(() => never)
        await crashAt(id, () => step.mock.calls.length === 1)
        expect(service.requests).toHaveLength(0)

        await observeWorkbench(id)
        expect(service.requests).toHaveLength(1)
        expect(delivery(id)).toBeNull()
    })

    it.each(["plan_review", "spec_ready", "refining"])("em %s, na leitura que antecede o envio, nada saiu: o processo novo avisa", async (stage) => {
        const id = await workbench(stage)
        let reading = false
        mocks.lookup.mockImplementationOnce((...args: Parameters<typeof localLookup>) => {
            hangReads([lastSource(stage)], () => (reading = true))
            localLookup(...args)
        })
        await crashAt(id, () => reading)
        expect(service.requests).toHaveLength(0)

        await observeWorkbench(id)
        expect(service.requests).toHaveLength(1)
        expect(delivery(id)).toBeNull()
    })

    it("a requisição só sai depois que a marca foi gravada", async () => {
        const id = await workbench("plan_review")
        let marking = false
        onMark(() => {
            marking = true
            return never
        })
        await crashAt(id, () => marking)
        expect(service.requests).toHaveLength(0)

        await observeWorkbench(id)
        expect(service.requests).toHaveLength(1)
        expect(delivery(id)).toBeNull()
    })

    it.each(["plan_review", "spec_ready", "refining"])("em %s, gravada a marca, o aviso sai sem consultar mais o banco, e a queda seguinte não o repete", async (stage) => {
        const id = await workbench(stage)
        let marked = false
        onMark(async (write) => {
            const result = await write()
            marked = true
            // O banco para de responder a partir da marca.
            hangReads([workbenches, refinements])
            vi.spyOn(mocks.attention, "updateOne").mockImplementation(() => never)
            return result
        })
        await crashAt(id, () => marked && service.requests.length === 1)

        await observeWorkbench(id)
        await observeWorkbench(id)
        expect(service.requests).toHaveLength(1)
        expect(delivery(id)).toBeNull()
    })

    it("depois do aceite, antes de gravar o resultado: o processo novo não repete", async () => {
        const id = await workbench("plan_review")
        const updateOne = mocks.attention.updateOne
        let accepted = false
        vi.spyOn(mocks.attention, "updateOne").mockImplementation(async (filter, update, options) => {
            // Só a deste caso: o processo caído em outro ainda desiste da conexão dele.
            if (filter._id !== id || !("$unset" in update)) return updateOne(filter, update, options)
            accepted = true
            return never
        })
        await crashAt(id, () => accepted)
        expect(service.requests).toHaveLength(1)

        await observeWorkbench(id)
        await observeWorkbench(id)
        expect(service.requests).toHaveLength(1)
        expect(delivery(id)).toBeNull()
    })
})

describe("espera resolvida por outro processo (a prévia usa o mesmo banco)", () => {
    const WORKING = { runState: "running", heartbeatAt: new Date(), runOwner: { id: "previa", preview: true } }
    /** Direto na coleção: a gravação do outro processo não passa pelo Mongoose deste. */
    const CASES: [string, { id: string }[], () => Promise<unknown>][] = [
        ["implementing", [{ id: "f1" }], () => AgenticWorkbench.collection.updateOne({ taskId: "t1" }, { $set: { ...WORKING, pendingForms: [] } })],
        ["spec_ready", [], () => AgenticWorkbench.collection.updateOne({ taskId: "t1" }, { $set: { ...WORKING, stage: "planning" } })],
        ["refining", [], () => TaskRefinement.collection.updateOne({ taskId: "t1" }, { $set: { ...WORKING, pendingForms: [] } })],
        // O encerramento do refinamento muda só o documento dele.
        ["spec_ready", [], () => TaskRefinement.collection.updateOne({ taskId: "t1" }, { $set: { closedAt: new Date() } })],
    ]
    const settle = () => new Promise((resolve) => setTimeout(resolve, 20))
    /** Aguarda uma releitura inteira da mesa: a segunda a partir daqui só começa depois que a primeira terminou. */
    const reread = async () => {
        const reads = vi.spyOn(workbenches, "findOne")
        await vi.waitFor(() => expect(reads.mock.calls.length).toBeGreaterThanOrEqual(2), { timeout: 4_000 })
        reads.mockRestore()
    }

    it.each(CASES)("em %s, antes da leitura que monta o aviso: ele não sai", async (stage, forms, answer) => {
        const id = await workbench(stage, forms)
        mocks.lookup.mockImplementationOnce((...args: Parameters<typeof localLookup>) => void answer().then(() => localLookup(...args)))
        await observeWorkbench(id)
        expect(service.requests).toHaveLength(0)
        expect(delivery(id)).toBeNull()
    })

    it.each(CASES.flatMap(([stage, forms, answer]) => (["antes", "depois"] as const).map((moment) => [stage, moment, forms, answer] as const)))("em %s, %s de a marca ser gravada e com a confirmação pendente: o aviso não sai", async (stage, moment, forms, answer) => {
        const id = await workbench(stage, forms)
        onMark(async (write) => {
            if (moment === "antes") await answer()
            const result = await write()
            if (moment === "depois") await answer()
            await reread()
            return result
        })
        await observeWorkbench(id)
        expect(service.requests).toHaveLength(0)
        expect(delivery(id)).toBeNull()
    })

    it("uma de duas perguntas respondida enquanto a marca é gravada: o aviso montado não sai, e o seguinte traz só a que falta", async () => {
        const id = await workbench("implementing", [{ id: "f1" }, { id: "f2" }])
        onMark(async (write) => {
            await AgenticWorkbench.collection.updateOne({ taskId: "t1" }, { $set: { pendingForms: [{ id: "f2" }] } })
            const result = await write()
            await reread()
            return result
        })
        await observeWorkbench(id)
        expect(service.requests).toHaveLength(0)
        expect(Object.values(delivery(id).devices)).toEqual([{ attempts: 1, keys: ["form:f1", "form:f2"] }])

        await observeWorkbench(id)
        expect(service.requests).toHaveLength(1)
        expect(delivery(id)).toBeNull()
    })

    it("dois dispositivos recebem na mesma passada, e o envio não muda a mesa", async () => {
        const ecdh = createECDH("prime256v1")
        ecdh.generateKeys()
        await registerPushDevice({ subscription: { endpoint: `https://web.push.apple.com:${service.port}/outro`, keys: { p256dh: ecdh.getPublicKey("base64url"), auth: randomBytes(16).toString("base64url") } } }, "https://opex.test", "dono")
        const id = await workbench("spec_ready")
        const before = structuredClone([workbenches.docs, refinements.docs])
        await observeWorkbench(id)
        expect(service.requests.map((request) => request.url).sort()).toEqual(["/abc", "/outro"])
        expect(delivery(id)).toBeNull()
        expect([workbenches.docs, refinements.docs]).toEqual(before)
    })

    it.each(CASES)("em %s, com o banco sem responder ao aviso: a resposta do dono é gravada na hora, sem nada a cancelar, e a confirmação atrasada não gera aviso", async (stage, forms, answer) => {
        const id = await workbench(stage, forms)
        const sessions = [AgenticWorkbench, TaskRefinement].map((model) => vi.spyOn(model, "startSession"))
        const writes = [workbenches, refinements].map((model) => vi.spyOn(model, "updateOne"))
        let confirm = () => {}
        const confirmed = new Promise<void>((resolve) => (confirm = resolve))
        let marking = false
        onMark(async (write) => {
            const result = await write()
            marking = true
            await confirmed
            return result
        })
        const observing = observeWorkbench(id)
        await vi.waitFor(() => expect(marking).toBe(true), { timeout: 4_000 })
        // O envio não gravou na mesa nem abriu transação: não há trava que dependa de um comando dele para ser solta.
        for (const spy of [...sessions, ...writes]) expect(spy).not.toHaveBeenCalled()
        await answer()

        expireMark!()
        await observing
        confirm()
        await settle()
        await observeWorkbench(id)
        expect(service.requests).toHaveLength(0)
        expect(delivery(id)).toBeNull()
    })

    it("a marca gravada só depois da desistência não encerra a tentativa seguinte", async () => {
        const id = await workbench("plan_review")
        let late: () => ReturnType<MemoryModel["updateOne"]> = () => never
        onMark((write) => {
            late = write
            void settle().then(() => expireMark!())
            return never
        })
        await observeWorkbench(id)
        vi.restoreAllMocks()
        controlLimits()
        vi.mocked(assertUrlIsSafeToFetch).mockImplementation(mocks.check)
        vi.mocked(createGuardedLookup).mockImplementation(() => mocks.lookup as never)
        expect(await late()).toMatchObject({ matchedCount: 0 })
        expect(service.requests).toHaveLength(0)

        await observeWorkbench(id)
        expect(service.requests).toHaveLength(1)
        expect(delivery(id)).toBeNull()
    })

    it("releitura sem resposta enquanto a marca demora: a leitura velha não autoriza o aviso, e a próxima tentativa avisa", async () => {
        const id = await workbench("plan_review")
        onMark(async (write) => {
            const [reads] = hangReads([workbenches])
            const result = await write()
            await settle()
            vi.mocked(performance.now).mockReturnValue(1_001)
            reads!.mockRestore()
            return result
        })
        await observeWorkbench(id)
        expect(service.requests).toHaveLength(0)
        expect(delivery(id)).toMatchObject({ devices: expect.any(Object) })

        vi.mocked(mocks.attention.updateOne).mockRestore()
        await observeWorkbench(id)
        expect(service.requests).toHaveLength(1)
        expect(delivery(id)).toBeNull()
    })
})
