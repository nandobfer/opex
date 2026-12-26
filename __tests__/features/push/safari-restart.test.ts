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

/** Prazos das consultas: a leitura da mesa e as demais. */
const READ = 1_000
const OTHER = 2_000
let limits: Record<number, Set<() => void>> = {}
/** Vence os prazos em curso. */
const expire = (ms: number) => limits[ms]!.forEach((run) => run())
/** Os prazos só vencem quando o teste manda: numa máquina lenta, o relógio real desistiria de um envio que o caso espera. */
function controlLimits(): void {
    const [schedule, cancel] = [globalThis.setTimeout, globalThis.clearTimeout]
    limits = { [READ]: new Set(), [OTHER]: new Set() }
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void, ms?: number, ...args: []) => {
        const open = limits[ms ?? 0]
        if (!open) return schedule(run, ms, ...args)
        open.add(run)
        return run
    }) as unknown as typeof setTimeout)
    vi.spyOn(globalThis, "clearTimeout").mockImplementation(((timer: unknown) => {
        if (typeof timer !== "function") return cancel(timer as Parameters<typeof clearTimeout>[0])
        for (const open of Object.values(limits)) open.delete(timer as () => void)
    }) as typeof clearTimeout)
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

    it("na releitura que segue a marca: não há como saber se saiu, e o processo novo não arrisca repetir", async () => {
        const id = await workbench("plan_review")
        let reading = false
        onMark(async (write) => {
            const result = await write()
            hangReads([workbenches], () => (reading = true))
            return result
        })
        await crashAt(id, () => reading)

        await observeWorkbench(id)
        expect(service.requests).toHaveLength(0)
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
            if (moment === "depois") await settle().then(answer)
            // A releitura só termina depois de confirmada a marca.
            const source = lastSource(stage === "implementing" ? "plan_review" : stage)
            const findOne = source.findOne
            vi.spyOn(source, "findOne").mockImplementation((filter) => {
                const query = findOne(filter)
                return { ...query, lean: () => settle().then(query.lean) }
            })
            return result
        })
        await observeWorkbench(id)
        expect(service.requests).toHaveLength(0)
        expect(delivery(id)).toBeNull()
    })

    it("uma de duas perguntas respondida enquanto a marca é gravada: o aviso sai pela que falta", async () => {
        const id = await workbench("implementing", [{ id: "f1" }, { id: "f2" }])
        onMark(async (write) => {
            await AgenticWorkbench.collection.updateOne({ taskId: "t1" }, { $set: { pendingForms: [{ id: "f2" }] } })
            return write()
        })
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

        expire(OTHER)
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
            void settle().then(() => expire(OTHER))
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

    it("a entrega trocada por outra antes da marca: o aviso não sai por ela", async () => {
        const id = await workbench("plan_review")
        onMark((write) => {
            delivery(id).key = "outra"
            return write()
        })
        await observeWorkbench(id)
        expect(service.requests).toHaveLength(0)
        expect(Object.values(delivery(id).devices)).toEqual([{ attempts: 0, keys: [expect.any(String)] }])
    })

    it("sem resposta da releitura no prazo, o aviso não sai, e a próxima tentativa avisa", async () => {
        const id = await workbench("plan_review")
        let reads: ReturnType<typeof hangReads> = []
        onMark(async (write) => {
            const result = await write()
            reads = hangReads([workbenches], () => void settle().then(() => expire(READ)))
            return result
        })
        await observeWorkbench(id)
        expect(service.requests).toHaveLength(0)
        expect(Object.values(delivery(id).devices)).toEqual([{ attempts: 1, keys: [expect.any(String)] }])

        reads[0]!.mockRestore()
        vi.mocked(mocks.attention.updateOne).mockRestore()
        await observeWorkbench(id)
        expect(service.requests).toHaveLength(1)
        expect(delivery(id)).toBeNull()
    })
})

describe("consulta sem resposta: a observação termina, e a seguinte avisa no mesmo processo", () => {
    const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

    it.each(["implementing", "spec_ready", "refining"])("em %s, na leitura que monta o aviso, com um pedido novo na fila", async (stage) => {
        const id = await workbench(stage, [{ id: "f1" }])
        const source = stage === "implementing" ? workbenches : refinements
        let reading = false
        mocks.lookup.mockImplementationOnce((...args: Parameters<typeof localLookup>) => {
            const reads = hangReads([source], () => {
                reading = true
                // Só esta leitura fica presa; o banco volta a responder às próximas.
                reads[0]!.mockRestore()
            })
            localLookup(...args)
        })
        const stuck = observeWorkbench(id)
        await vi.waitFor(() => expect(reading).toBe(true), { timeout: 4_000 })
        await AgenticWorkbench.collection.updateOne({ taskId: "t1" }, { $set: { pendingForms: [{ id: "f1" }, { id: "f2" }] } })
        const next = observeWorkbench(id)
        await settle()
        expect(service.requests).toHaveLength(0)

        expire(READ)
        await Promise.all([stuck, next])
        expect(service.requests).toHaveLength(1)
        expect(delivery(id)).toBeNull()
    })

    it.each<[string, number, () => MemoryModel, "findOne" | "findById" | "find" | "updateOne", number]>([
        ["a primeira leitura da mesa", READ, () => workbenches, "findOne", 1],
        ["o registro de avisos", OTHER, () => mocks.attention, "findById", 1],
        ["a lista de dispositivos", OTHER, () => mocks.devices, "find", 1],
        ["a mesa em foco", OTHER, () => mocks.devices, "findById", 1],
        ["a inscrição do dispositivo", OTHER, () => mocks.devices, "findById", 2],
        ["as chaves do servidor", OTHER, () => mocks.vapid, "findById", 1],
    ])("%s", async (_, ms, model, method, nth) => {
        const id = await workbench("plan_review")
        const real = model()[method] as (...args: unknown[]) => unknown
        let calls = 0
        // Presa só na `nth` chamada: um elo da consulta devolve a si mesmo e nunca termina.
        const hung: Record<string, unknown> = { select: () => hung, lean: () => never }
        vi.spyOn(model(), method).mockImplementation(((...args: unknown[]) => (++calls === nth ? hung : real(...args))) as never)
        const stuck = observeWorkbench(id).catch(() => undefined)
        await vi.waitFor(() => expect(calls).toBe(nth), { timeout: 4_000 })
        await settle()
        const next = observeWorkbench(id)
        expire(ms)
        await stuck
        await next
        expect(service.requests).toHaveLength(1)
        expect(delivery(id)).toBeNull()
    })

    it("a gravação do resultado, sem repetir o aviso", async () => {
        const id = await workbench("plan_review")
        const updateOne = mocks.attention.updateOne
        let finishing = false
        vi.spyOn(mocks.attention, "updateOne").mockImplementation((filter, update, options) => {
            if (finishing || !("$unset" in update)) return updateOne(filter, update, options)
            finishing = true
            return never
        })
        const stuck = observeWorkbench(id)
        await vi.waitFor(() => expect(finishing).toBe(true), { timeout: 4_000 })
        const next = observeWorkbench(id)
        await settle()
        expire(OTHER)
        await Promise.all([stuck, next])
        expect(service.requests).toHaveLength(1)
        expect(delivery(id)).toBeNull()
    })
})
