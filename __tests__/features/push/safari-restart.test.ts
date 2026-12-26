import { createECDH, randomBytes } from "node:crypto"
// O envio importa a biblioteca sob demanda: carregada aqui, não conta no prazo do primeiro caso.
import "web-push"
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
vi.mock("guarded-fetch", () => ({ assertUrlIsSafeToFetch: mocks.check, createGuardedLookup: () => mocks.lookup }))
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
/** As gravações sem interceptação: `spyOn` repetido devolve o mesmo dublê. */
const writes = new Map([workbenches, refinements].map((model) => [model, model.updateOne]))

let service: Awaited<ReturnType<typeof startPushService>>
const STARTED = new Date(Date.now() - 60 * 60_000)
const never = new Promise<never>(() => undefined)

async function workbench(stage: string, forms: { id: string }[] = []): Promise<string> {
    const run = { runState: "idle", pendingPermissions: [], pendingForms: [], turnStartedAt: STARTED }
    await refinements.create({ taskId: "t1", ...run, updatedAt: STARTED, resolved: stage !== "refining", closedAt: null, ...(stage === "refining" ? { pendingForms: [{ id: "f1" }] } : {}) })
    return String((await workbenches.create({ taskId: "t1", taskCode: "OPE-1", taskTitle: "Tarefa", stage, updatedAt: STARTED, ...run, pendingForms: forms }))._id)
}

/** A memória de um processo não passa para o seguinte. */
function forgetProcess(): void {
    for (const key of ["opex.workbench-attention-running", "opex.write-watch"]) delete (globalThis as unknown as Record<symbol, unknown>)[Symbol.for(key)]
}

/** O processo cai no instante em que chega a `reached`: a observação em curso nunca termina, e a do processo novo começa do zero. */
async function crashAt(id: string, reached: () => boolean): Promise<void> {
    void observeWorkbench(id)
    await vi.waitFor(() => expect(reached()).toBe(true), { timeout: 4_000 })
    vi.restoreAllMocks()
    forgetProcess()
}

const delivery = (id: string) => mocks.attention.docs.find((doc) => doc._id === id)?.delivery
const isMark = (update: Record<string, unknown>) => Object.keys((update.$set as object | undefined) ?? {}).some((path) => path.startsWith("pushReleases."))
/** Documento onde a espera de cada etapa é liberada por último. */
const lastSource = (stage: string) => (stage === "refining" ? refinements : workbenches)

/** Intercepta a gravação da marca; as outras seguem. */
function onMark(model: MemoryModel, handle: (write: () => Promise<{ matchedCount: number; upsertedCount: number; modifiedCount: number }>) => ReturnType<MemoryModel["updateOne"]>) {
    const updateOne = writes.get(model)!
    vi.spyOn(model, "updateOne").mockImplementation((filter, update, options) => (isMark(update) ? handle(() => updateOne(filter, update, options)) : updateOne(filter, update, options)))
}

beforeEach(async () => {
    forgetProcess()
    vi.stubEnv("NODE_ENV", "production")
    vi.stubEnv("INTEGRATIONS_ENCRYPTION_KEY", randomBytes(32).toString("base64"))
    for (const model of [workbenches, refinements, mocks.attention, mocks.devices, mocks.vapid]) model.docs.length = 0
    service = await startPushService()
    mocks.check.mockReset().mockImplementation(async (url: string) => ({ url: new URL(url) }))
    mocks.lookup.mockReset().mockImplementation(localLookup)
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
        expect(workbenches.docs[0]).not.toHaveProperty("pushReleases")

        await observeWorkbench(id)
        expect(service.requests).toHaveLength(1)
        expect(delivery(id)).toBeNull()
    })

    it.each([
        ["da mesa", "plan_review"],
        ["do refinamento", "spec_ready"],
    ])("na releitura %s, nada saiu: o processo novo avisa", async (_, stage) => {
        const id = await workbench(stage)
        let reads = 0
        // A segunda leitura é a que antecede o envio.
        const model = stage === "plan_review" ? workbenches : refinements
        const findOne = model.findOne
        vi.spyOn(model, "findOne").mockImplementation((...args) => (++reads === 2 ? ({ lean: () => never } as never) : findOne(...args)))
        await crashAt(id, () => reads === 2)
        expect(service.requests).toHaveLength(0)

        await observeWorkbench(id)
        expect(service.requests).toHaveLength(1)
        expect(delivery(id)).toBeNull()
    })

    it.each(["plan_review", "spec_ready", "refining"])("em %s, a requisição só sai depois que a marca foi gravada", async (stage) => {
        const id = await workbench(stage)
        let marking = false
        onMark(lastSource(stage), () => {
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
        onMark(lastSource(stage), async (write) => {
            const result = await write()
            marked = true
            // O banco para de responder a partir da marca.
            for (const model of [workbenches, refinements]) {
                vi.spyOn(model, "findOne").mockImplementation(() => ({ lean: () => never }) as never)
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
            if (!("$unset" in update)) return updateOne(filter, update, options)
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

describe("mesa que muda enquanto o envio é liberado, sem nada publicado ainda", () => {
    const WORKING = { runState: "running", heartbeatAt: new Date(), runOwner: { id: "este", preview: false } }
    type Moment = "before" | "written" | "pending"

    /** O dono responde no instante pedido, pelo modelo real. Nada é publicado: o Pusher e o timer ainda estão pendentes. */
    function answerAt(model: MemoryModel, moment: Moment, answer: () => Promise<unknown>) {
        let answered = false
        onMark(model, async (write) => {
            if (answered) return write()
            answered = true
            if (moment === "before") await answer()
            const result = await write()
            if (moment === "written") await answer()
            if (moment === "pending") {
                // A resposta do dono já está no banco, mas quem a gravou ainda não recebeu a confirmação.
                for (const target of [workbenches, refinements]) {
                    const updateOne = writes.get(target)!
                    vi.spyOn(target, "updateOne").mockImplementation(async (filter, update, options) => {
                        const written = await updateOne(filter, update, options)
                        return isMark(update) || "$unset" in update ? written : never
                    })
                }
                void answer()
                await new Promise((resolve) => setTimeout(resolve, 20))
            }
            return result
        })
    }

    const MOMENTS: [string, Moment][] = [
        ["antes de a marca chegar ao banco", "before"],
        ["antes de a resposta da marca voltar", "written"],
        ["e ainda sem confirmação, antes de a resposta da marca voltar", "pending"],
    ]

    it.each(MOMENTS)("pergunta respondida %s: o aviso não sai", async (_, moment) => {
        const id = await workbench("implementing", [{ id: "f1" }])
        answerAt(workbenches, moment, () => AgenticWorkbench.updateOne({ _id: id }, { $set: { ...WORKING, pendingForms: [] } }).exec())
        await observeWorkbench(id)
        expect(workbenches.docs[0]).toMatchObject({ pendingForms: [], runState: "running" })
        expect(service.requests).toHaveLength(0)
        expect(delivery(id)).toBeNull()
    })

    it.each(MOMENTS)("especificação encaminhada %s: o aviso não sai", async (_, moment) => {
        const id = await workbench("spec_ready")
        answerAt(workbenches, moment, () => AgenticWorkbench.updateOne({ _id: id }, { $set: { ...WORKING, stage: "planning" } }).exec())
        await observeWorkbench(id)
        expect(service.requests).toHaveLength(0)
        expect(delivery(id)).toBeNull()
    })

    it.each([...MOMENTS, ["entre a marca da mesa e a do refinamento", "written", "workbench"]] as [string, Moment, string?][])("pergunta do refinamento respondida %s: o aviso não sai", async (_, moment, mark) => {
        const id = await workbench("refining")
        answerAt(mark ? workbenches : refinements, moment, () => TaskRefinement.updateOne({ taskId: "t1" }, { $set: { ...WORKING, pendingForms: [] } }).exec())
        await observeWorkbench(id)
        expect(service.requests).toHaveLength(0)
        expect(delivery(id)).toBeNull()
    })

    it.each(["before", "written"] as const)("mudança que não resolve o pedido (%s): lê de novo e avisa uma vez", async (moment) => {
        const id = await workbench("plan_review")
        answerAt(workbenches, moment, () => AgenticWorkbench.updateOne({ _id: id }, { $set: { taskTitle: "Outro" } }).exec())
        await observeWorkbench(id)
        expect(service.requests).toHaveLength(1)
        expect(delivery(id)).toBeNull()
    })

    it("outra mesa que muda, ou o guia da entrega, não atrasa o envio", async () => {
        const id = await workbench("plan_review")
        const marks = vi.fn()
        onMark(workbenches, async (write) => {
            marks()
            const result = await write()
            await AgenticWorkbench.updateOne({ _id: "f".repeat(24) }, { $set: { ...WORKING } })
            await AgenticWorkbench.updateOne({ _id: id }, { $set: { "guideAutoRun.error": "x" } }, { timestamps: false })
            return result
        })
        await observeWorkbench(id)
        expect(marks).toHaveBeenCalledTimes(1)
        expect(service.requests).toHaveLength(1)
    })
})
