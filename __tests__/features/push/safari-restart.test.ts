import { createECDH, randomBytes } from "node:crypto"
// O envio importa a biblioteca sob demanda: carregada aqui, não conta no prazo do primeiro caso.
import "web-push"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { MemoryModel } from "../../helpers/memory-model"
import { localLookup, startPushService } from "../../helpers/push-service"

/** Observador, envio e conexão reais, com um serviço de entrega local: o processo cai em cada ponto da entrega ao Safari. */

const mocks = vi.hoisted(() => ({
    workbenches: null as unknown as MemoryModel,
    refinements: null as unknown as MemoryModel,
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
vi.mock("@/lib/db/models/Agentic", async () => ({ AgenticWorkbench: (mocks.workbenches = (await import("../../helpers/memory-model")).memoryModel()) }))
vi.mock("@/lib/db/models/Refinement", async () => ({ TaskRefinement: (mocks.refinements = (await import("../../helpers/memory-model")).memoryModel()) }))
vi.mock("@/lib/db/models/Push", async () => {
    const { memoryModel } = await import("../../helpers/memory-model")
    return { WorkbenchAttention: (mocks.attention = memoryModel()), PushVapid: (mocks.vapid = memoryModel()), PushSubscription: (mocks.devices = memoryModel()) }
})
vi.mock("@/features/agentic/server/dto", () => ({ asStage: (value: string) => value, asRunState: (value: string) => value }))
vi.mock("@/features/agentic/server/hub", () => ({ isWorkbenchActive: () => false }))
vi.mock("@/features/agentic/server/restart-state", () => ({ waitRestartSweep: async () => undefined, runObserver: () => ({ id: "este", preview: false }) }))

import { observeWorkbench } from "@/features/agentic/server/attention"
import { registerPushDevice } from "@/features/push/server/subscriptions"

let service: Awaited<ReturnType<typeof startPushService>>
const STARTED = new Date(Date.now() - 60 * 60_000)
const never = new Promise<never>(() => undefined)

async function workbench(stage: string): Promise<string> {
    const run = { runState: "idle", pendingPermissions: [], pendingForms: [], turnStartedAt: STARTED }
    await mocks.refinements.create({ taskId: "t1", ...run, resolved: true, closedAt: null })
    return String((await mocks.workbenches.create({ taskId: "t1", taskCode: "OPE-1", taskTitle: "Tarefa", stage, updatedAt: STARTED, ...run }))._id)
}

/** O processo cai no instante em que chega a `reached`: a observação em curso nunca termina, e a do processo novo começa do zero. */
async function crashAt(id: string, reached: () => boolean): Promise<void> {
    void observeWorkbench(id)
    await vi.waitFor(() => expect(reached()).toBe(true), { timeout: 4_000 })
    vi.restoreAllMocks()
    delete (globalThis as unknown as Record<symbol, unknown>)[Symbol.for("opex.workbench-attention-running")]
}

const delivery = (id: string) => mocks.attention.docs.find((doc) => doc._id === id)?.delivery
const isMark = (update: Record<string, unknown>) => Object.keys((update.$set as object | undefined) ?? {}).some((path) => path.endsWith(".sending"))

beforeEach(async () => {
    vi.stubEnv("NODE_ENV", "production")
    vi.stubEnv("INTEGRATIONS_ENCRYPTION_KEY", randomBytes(32).toString("base64"))
    for (const model of [mocks.workbenches, mocks.refinements, mocks.attention, mocks.devices, mocks.vapid]) model.docs.length = 0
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
        expect(Object.values((delivery(id) as { devices: object }).devices)).toEqual([expect.not.objectContaining({ sending: true })])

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
        const hang = () => ({ select: () => ({ lean: () => never }) }) as never
        if (stage === "plan_review") {
            const findById = mocks.workbenches.findById
            vi.spyOn(mocks.workbenches, "findById").mockImplementation((...args) => (++reads === 2 ? hang() : findById(...args)))
        } else {
            const findOne = mocks.refinements.findOne
            vi.spyOn(mocks.refinements, "findOne").mockImplementation((...args) => (++reads === 2 ? hang() : findOne(...args)))
        }
        await crashAt(id, () => reads === 2)
        expect(service.requests).toHaveLength(0)

        await observeWorkbench(id)
        expect(service.requests).toHaveLength(1)
        expect(delivery(id)).toBeNull()
    })

    it("a requisição só sai depois que a marca foi gravada", async () => {
        const id = await workbench("plan_review")
        const updateOne = mocks.attention.updateOne
        let marking = false
        vi.spyOn(mocks.attention, "updateOne").mockImplementation(async (filter, update, options) => {
            if (!isMark(update)) return updateOne(filter, update, options)
            marking = true
            return never
        })
        await crashAt(id, () => marking)
        expect(service.requests).toHaveLength(0)

        await observeWorkbench(id)
        expect(service.requests).toHaveLength(1)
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

describe("pedido resolvido enquanto a marca do envio é gravada", () => {
    it.each([
        ["da mesa", "plan_review"],
        ["do refinamento", "spec_ready"],
    ])("%s: o aviso não sai", async (_, stage) => {
        const id = await workbench(stage)
        const updateOne = mocks.attention.updateOne
        let release: (() => void) | undefined
        vi.spyOn(mocks.attention, "updateOne").mockImplementation(async (filter, update, options) => {
            const written = await updateOne(filter, update, options)
            if (isMark(update)) await new Promise<void>((resolve) => (release = resolve))
            return written
        })
        const observing = observeWorkbench(id)
        await vi.waitFor(() => expect(release).toBeDefined(), { timeout: 4_000 })
        // O dono decide pelo computador: a mesa volta a trabalhar.
        await mocks.workbenches.updateOne({ _id: id }, { $set: { stage: "implementing", runState: "running", heartbeatAt: new Date(), runOwner: "este" } })
        release!()
        await observing
        expect(service.requests).toHaveLength(0)
        expect(delivery(id)).toBeNull()
    })
})
