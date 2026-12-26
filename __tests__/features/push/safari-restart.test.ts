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

/** Vence o prazo da trava em curso. */
let expireLock: (() => void) | null = null
/** O prazo da trava só vence quando o teste manda: numa máquina lenta, o relógio real desistiria de um envio que o caso espera. */
function controlLockLimit(): void {
    const schedule = globalThis.setTimeout
    expireLock = null
    vi.spyOn(performance, "now").mockReturnValue(0)
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void, ms?: number, ...args: []) => {
        if (ms !== 2_000) return schedule(run, ms, ...args)
        expireLock = run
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
    controlLockLimit()
    forgetProcess()
    for (const model of [workbenches, refinements]) model.expireLocks()
}

const delivery = (id: string) => mocks.attention.docs.find((doc) => doc._id === id)?.delivery
const isMark = (update: Record<string, unknown>) => Object.keys((update.$set as object | undefined) ?? {}).some((path) => path.endsWith(".sending"))
/** De onde vem a espera de cada etapa: o documento travado por último. */
const lastSource = (stage: string) => (stage === "plan_review" ? workbenches : refinements)

/** Intercepta a gravação da marca; as outras seguem. */
function onMark(handle: (write: () => ReturnType<MemoryModel["updateOne"]>) => ReturnType<MemoryModel["updateOne"]>) {
    const updateOne = mocks.attention.updateOne
    vi.spyOn(mocks.attention, "updateOne").mockImplementation((filter, update, options) => (isMark(update) ? handle(() => updateOne(filter, update, options)) : updateOne(filter, update, options)))
}

beforeEach(async () => {
    forgetProcess()
    vi.stubEnv("NODE_ENV", "production")
    vi.stubEnv("INTEGRATIONS_ENCRYPTION_KEY", randomBytes(32).toString("base64"))
    for (const model of [workbenches, refinements, mocks.attention, mocks.devices, mocks.vapid]) model.docs.length = 0
    service = await startPushService()
    controlLockLimit()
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
        vi.spyOn(lastSource(stage), "lockOne").mockImplementation(() => {
            reading = true
            return never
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
            for (const model of [workbenches, refinements]) {
                vi.spyOn(model, "findOne").mockImplementation(() => ({ lean: () => never }) as never)
                vi.spyOn(model, "lockOne").mockImplementation(() => never)
            }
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

    it.each(CASES)("em %s, antes da leitura travada: o aviso não sai e a mesa fica solta", async (stage, forms, answer) => {
        const id = await workbench(stage, forms)
        mocks.lookup.mockImplementationOnce((...args: Parameters<typeof localLookup>) => void answer().then(() => localLookup(...args)))
        await observeWorkbench(id)
        expect(service.requests).toHaveLength(0)
        expect(delivery(id)).toBeNull()
        // Desistiu sem enviar: a mesa não pode continuar travada.
        let free = false
        void answer().then(() => (free = true))
        await vi.waitFor(() => expect(free).toBe(true))
    })

    it.each(CASES)("em %s, durante a leitura travada: começa de novo e o aviso não sai", async (stage, forms, answer) => {
        const id = await workbench(stage, forms)
        const model = stage === "implementing" ? workbenches : refinements
        vi.spyOn(model, "lockOne").mockImplementationOnce(async () => {
            // A outra gravação ganhou a corrida: o banco recusa a trava. A mesa já travada só é solta depois da recusa.
            void answer()
            throw Object.assign(new Error("WriteConflict"), { hasErrorLabel: (label: string) => label === "TransientTransactionError" })
        })
        await observeWorkbench(id)
        expect(service.requests).toHaveLength(0)
        expect(delivery(id)).toBeNull()
    })

    it.each(CASES.flatMap(([stage, forms, answer]) => (["antes", "depois"] as const).map((moment) => [stage, moment, forms, answer] as const)))("em %s, %s de a marca ser gravada: a resposta só entra no banco depois que o aviso saiu", async (stage, moment, forms, answer) => {
        const id = await workbench(stage, forms)
        // O serviço nunca responde: a trava não pode durar até lá.
        service.state.reply = "silence"
        let answered = false
        let held = false
        onMark(async (write) => {
            const start = async () => {
                void answer().then(() => (answered = true))
                await settle()
                held = !answered
            }
            if (moment === "antes") await start()
            const result = await write()
            if (moment === "depois") await start()
            return result
        })
        void observeWorkbench(id)
        await vi.waitFor(() => expect(service.requests).toHaveLength(1), { timeout: 4_000 })
        expect(held).toBe(true)
        await vi.waitFor(() => expect(answered).toBe(true))
        forgetProcess()
    })

    it("a trava não muda a mesa, e dois dispositivos com ela recebem na mesma passada", async () => {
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

    it("mesa que outro processo não solta: nada sai agora, e a próxima tentativa avisa", async () => {
        const id = await workbench("plan_review")
        const other = await workbenches.startSession()
        other.startTransaction()
        await workbenches.lockOne({ taskId: "t1" }, other)
        await observeWorkbench(id)
        expect(service.requests).toHaveLength(0)
        expect(delivery(id)).toMatchObject({ devices: expect.any(Object) })

        await other.endSession()
        await observeWorkbench(id)
        expect(service.requests).toHaveLength(1)
        expect(delivery(id)).toBeNull()
    })

    it.each(CASES)("em %s, com a gravação da marca sem resposta: a resposta do dono é gravada, e a confirmação atrasada não gera aviso", async (stage, forms, answer) => {
        const id = await workbench(stage, forms)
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
        let answered = false
        void answer().then(() => (answered = true))
        await settle()
        expect(answered).toBe(false)
        // Vence o prazo da trava, com a confirmação ainda pendente.
        expireLock!()
        await vi.waitFor(() => expect(answered).toBe(true), { timeout: 4_000 })

        confirm()
        await observing
        await settle()
        await observeWorkbench(id)
        expect(service.requests).toHaveLength(0)
        expect(delivery(id)).toBeNull()
    })

    it("com a leitura do refinamento sem resposta, a mesa já travada é solta, e a próxima tentativa avisa", async () => {
        const id = await workbench("spec_ready")
        vi.spyOn(refinements, "lockOne").mockImplementationOnce(() => {
            void settle().then(() => expireLock!())
            return never
        })
        await observeWorkbench(id)
        expect(service.requests).toHaveLength(0)
        await workbenches.updateOne({ _id: id }, { $set: { taskTitle: "Outra" } })

        await observeWorkbench(id)
        expect(service.requests).toHaveLength(1)
        expect(delivery(id)).toBeNull()
    })

    it("a marca gravada só depois da desistência não encerra a tentativa seguinte", async () => {
        const id = await workbench("plan_review")
        let late: () => ReturnType<MemoryModel["updateOne"]> = () => never
        onMark((write) => {
            late = write
            void settle().then(() => expireLock!())
            return never
        })
        await observeWorkbench(id)
        vi.restoreAllMocks()
        controlLockLimit()
        vi.mocked(assertUrlIsSafeToFetch).mockImplementation(mocks.check)
        vi.mocked(createGuardedLookup).mockImplementation(() => mocks.lookup as never)
        expect(await late()).toMatchObject({ matchedCount: 0 })
        expect(service.requests).toHaveLength(0)

        await observeWorkbench(id)
        expect(service.requests).toHaveLength(1)
        expect(delivery(id)).toBeNull()
    })

    it("confirmação que chega com o prazo vencido, antes de o temporizador rodar: o aviso não sai", async () => {
        const id = await workbench("plan_review")
        onMark(async (write) => {
            const result = await write()
            vi.mocked(performance.now).mockReturnValue(2_000)
            return result
        })
        await observeWorkbench(id)
        expect(service.requests).toHaveLength(0)
        expect(delivery(id)).toMatchObject({ devices: expect.any(Object) })
    })
})
