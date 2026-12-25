import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { EngineInput } from "@/features/prognostic-agent/server/engines/types"

/**
 * Rotina do acompanhamento (OPE-279): quando gasta, quando espera e que nada se repete. O banco fica em memória com os índices
 * únicos do modelo, o relógio é o do teste e os provedores são simulados.
 */

const mocks = vi.hoisted(() => ({
    publish: vi.fn(async (..._args: unknown[]) => undefined),
    audit: vi.fn(async (_entry: Record<string, unknown>) => undefined),
    read: vi.fn(),
    openOpex: vi.fn(),
    openHost: vi.fn(),
    status: vi.fn(),
    pool: vi.fn(),
    keys: vi.fn(),
    hosts: vi.fn(),
    scope: { deliveries: [] as unknown[], links: [] as unknown[] },
}))

vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(async () => undefined), recordAudit: mocks.audit, AcaoAuditoria: { CRIAR: "CRIAR", ATUALIZAR: "ATUALIZAR", EXCLUIR: "EXCLUIR", EXECUTAR: "EXECUTAR", ABORTAR: "ABORTAR" } }))
vi.mock("@/lib/pusher/channels", () => ({ publishAppEvent: mocks.publish }))
vi.mock("@/lib/db/models/Prognostic", async () => (await import("../../helpers/prognostic")).prognosticModels())
vi.mock("@/lib/db/models/PrognosticMonitor", async () => (await import("../../helpers/prognostic")).monitorModels())
vi.mock("@/lib/db/models/DevTask", async () => ({ DevTask: (await import("../../helpers/memory-model")).memoryModel() }))
vi.mock("@/lib/db/models/Epic", async () => {
    const { memoryModel } = await import("../../helpers/memory-model")
    return { Epic: memoryModel(), TaskDependency: memoryModel(), TaskDelivery: memoryModel() }
})
vi.mock("@/features/epics/server/states", () => ({ loadNodeStates: async () => new Map() }))
vi.mock("@/features/observability/server/contract", () => ({ runObservabilityRead: mocks.read }))
vi.mock("@/features/observability/server/grants", () => ({ revokeObservabilityGrant: async () => true }))
vi.mock("@/features/prognostic-agent/server/scope", async (original) => ({
    ...(await original<typeof import("@/features/prognostic-agent/server/scope")>()),
    loadEpicRef: async (id: string) => ({ id, code: "OPE-9", title: "Épico", color: "#fff", icon: "layers", status: "active" }),
    epicRefs: async () => new Map(),
    loadEpicScope: async () => ({ deliveries: mocks.scope.deliveries, projects: new Map([["opex", {}]]), observed: 1 }),
    loadLinks: async () => mocks.scope.links,
    loadDependents: async () => ({}),
}))
vi.mock("@/features/prognostic-agent/server/consumption", () => ({ engineStatus: mocks.status }))
vi.mock("@/features/prognostic-agent/server/costs", () => ({ opexRunCost: async () => ({ tableUsd: 0.2, effectiveUsd: 0.2, estimatedUsd: null, note: null }), hostRunCost: (usd: number) => ({ tableUsd: null, effectiveUsd: null, estimatedUsd: usd, note: null }) }))
vi.mock("@/features/prognostic-agent/server/engines/opex", () => ({ openOpexEngine: mocks.openOpex }))
vi.mock("@/features/prognostic-agent/server/engines/opencode", () => ({ openOpencodeEngine: mocks.openHost }))
vi.mock("@nandobfer/integracoes/modules/integrations/ia/ai/api-keys", () => ({ getAiProviderKeyPool: mocks.pool }))
vi.mock("@nandobfer/integracoes/modules/integrations/ia/features/ai/server/api-keys", () => ({ keyRingProvider: (id: string) => id, listAiApiKeys: mocks.keys }))
vi.mock("@/features/opencode-accounts/server/service", () => ({ listAuthProviders: mocks.hosts }))

import { Epic } from "@/lib/db/models/Epic"
import type { IPrognosticRun } from "@/lib/db/models/Prognostic"
import type { IPrognosticMonitor } from "@/lib/db/models/PrognosticMonitor"
import { DEFAULT_MONITOR_CONFIG, type MonitorConfig } from "@/features/prognostic-agent/monitor/schemas"
import { authorizeMonitor, checkMonitorNow, disableMonitor, getMonitor, saveMonitor, setMonitorPaused } from "@/features/prognostic-agent/monitor/server/service"
import { addNotices } from "@/features/prognostic-agent/monitor/server/events"
import { runPrognosticMonitor } from "@/features/prognostic-agent/monitor/server/tick"
import type { PrognosticSettings } from "@/features/prognostic-agent/schemas"
import type { DeliveryScopeDto } from "@/features/prognostic-agent/types"
import { startRun } from "@/features/prognostic-agent/server/runs"
import { saveAgentSettings, saveEpicSettings } from "@/features/prognostic-agent/server/settings"
import { DAY, delivery, EPIC, findingInput, HOUR, link, monitorDb, prognosticDb, readsOf, reportText, resetPrognostic, row, settings, stats, T1 } from "../../helpers/prognostic"

const START = Date.parse("2026-12-10T12:00:00.000Z")
const MINUTE = 60_000
const owner = { id: "dono", name: "Dono" } as Parameters<typeof saveMonitor>[2]
const runs = () => prognosticDb.runs.docs as unknown as IPrognosticRun[]
const monitor = () => monitorDb.monitors.docs[0] as unknown as IPrognosticMonitor
const pass = (ms: number) => vi.setSystemTime(Date.now() + ms)
const settled = () => vi.waitFor(() => expect(runs().every(({ applied }) => applied)).toBe(true))
const tick = async () => {
    // A versão continua no ar enquanto o relógio anda.
    mocks.scope.deliveries = (mocks.scope.deliveries as DeliveryScopeDto[]).map((item) => ({ ...item, exposure: item.exposure.map((stretch) => ({ ...stretch, to: new Date().toISOString() })) }))
    const text = await runPrognosticMonitor()
    await settled()
    return text
}
const config = (change: Partial<MonitorConfig> = {}): MonitorConfig => ({ ...DEFAULT_MONITOR_CONFIG, monthlyTokens: 50_000_000, monthlyUsd: 100, ...change })
const activate = async (change: Partial<MonitorConfig> = {}) => {
    const { billing } = await getMonitor(EPIC)
    return saveMonitor(EPIC, { config: config(change), billing: billing!.fingerprint }, owner)
}
const calls = () => mocks.openOpex.mock.calls.length + mocks.openHost.mock.calls.length
const limited = (change: Partial<PrognosticSettings> = {}) => settings({ limits: { ...settings().limits, maxCostUsd: 2 }, ...change })

const cited = () => {
    const current = String(runs().find(({ status }) => status === "analyzing")?._id)
    const found = prognosticDb.evidence.docs.find(({ metric, taskId, runId }) => runId === current && metric === "error_rate" && taskId === T1) as { seq: number } | undefined
    return reportText({ findings: [findingInput({ facts: [{ id: `F${found?.seq ?? 0}`, reading: "up" }] })] })
}
function engine(answer: () => string | Error = cited) {
    const open = async (input: EngineInput) => ({
        ask: async () => {
            await input.beginCall()
            await input.onUsage({ inputTokens: 100, outputTokens: 20, cachedTokens: 0, reasoningTokens: 0, totalTokens: 120, reportedUsd: 0.01 })
            await input.endCall()
            const text = answer()
            if (text instanceof Error) throw text
            return text
        },
        close: async () => undefined,
    })
    mocks.openOpex.mockImplementation(open)
    mocks.openHost.mockImplementation(open)
}
const status = (change: Record<string, unknown> = {}) => async (chosen: PrognosticSettings) => ({ ok: true, reason: null, providerLabel: "Gemini", modelLabel: "Modelo", limits: chosen.limits, consumption: { origin: "Chave", quota: { state: "ok", message: "", windows: [] }, pricing: { known: true, message: "" } }, ...change })

beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: START })
    vi.clearAllMocks()
    resetPrognostic()
    const old = new Date(START - 60 * DAY).toISOString()
    mocks.scope.deliveries = [delivery({ publishedAt: old, lastPublishedAt: old })]
    mocks.scope.links = [link()]
    mocks.read.mockImplementation(readsOf())
    mocks.status.mockImplementation(status())
    mocks.pool.mockResolvedValue([{ id: "k1", name: "Principal", apiKey: "segredo-1" }])
    mocks.keys.mockResolvedValue([{ id: "k1", billing: { mode: "usage" } }])
    mocks.hosts.mockResolvedValue([{ id: "anthropic", name: "Anthropic", providers: ["anthropic"], accounts: [{ id: "c1", label: "Conta", method: "oauth", active: true, inRotation: true }], envConnections: [] }])
    ;(Epic as unknown as { docs: Record<string, unknown>[] }).docs.splice(0, Infinity, { _id: "e", taskId: EPIC, status: "active" })
    engine()
    await saveAgentSettings(limited(), owner)
})
afterEach(() => void vi.useRealTimers())

describe("uma análise quando há base", () => {
    it("dispara uma vez, registra a origem e marca a próxima", async () => {
        await activate()
        expect(await tick()).toContain("1 análise(s) iniciada(s)")
        expect(runs()).toHaveLength(1)
        expect(runs()[0]).toMatchObject({ status: "completed", trigger: { kind: "periodic", minSample: 30 } })
        await vi.waitFor(() => expect(monitor()).toMatchObject({ attempt: null, wait: null }))
        expect(new Date(monitor().nextAt!).getTime()).toBeGreaterThanOrEqual(START + 7 * DAY)
        pass(MINUTE)
        await tick()
        expect(runs()).toHaveLength(1)
        // O resultado fica como proposta em aberto: a rotina não decide nem cria tarefa.
        expect(prognosticDb.proposals.docs).toMatchObject([{ status: "open" }])
        pass(8 * DAY)
        await tick()
        expect(runs()).toHaveLength(2)
    })

    it("sem amostra não há chamada paga nem relatório vazio, e a espera diz o que falta", async () => {
        mocks.read.mockImplementation(readsOf([row({ a: stats(3), b: stats(3) })]))
        await activate()
        await tick()
        expect(runs()).toHaveLength(0)
        expect(calls()).toBe(0)
        expect(await getMonitor(EPIC)).toMatchObject({ state: "collecting", wait: { reason: "evidence", nextAt: new Date(START + 6 * HOUR).toISOString() }, checks: expect.arrayContaining([expect.objectContaining({ code: "OPE-1", ready: false })]) })
        expect(monitorDb.days.docs).toMatchObject([{ checks: 1, started: 0, waits: { evidence: 1 } }])
        // Os dados chegam: conferir já libera a rotina, sem disparar daqui.
        mocks.read.mockImplementation(readsOf())
        expect(await checkMonitorNow(EPIC)).toMatchObject({ wait: null })
        expect(runs()).toHaveLength(0)
        await tick()
        expect(runs()).toHaveLength(1)
    })

    it("a amostra exigida no acompanhamento vale para a conferência", async () => {
        await activate({ minSample: 5_000 })
        await tick()
        expect(monitor().wait).toMatchObject({ reason: "evidence" })
        expect(runs()).toHaveLength(0)
    })

    it("sem medição nova das entregas do épico não repete a análise, mesmo com amostra antiga na janela", async () => {
        await activate({ frequencyDays: 1 })
        await tick()
        await vi.waitFor(() => expect(monitor().attempt).toBeNull())
        // A operação do épico deixou de ser usada depois da primeira análise; a janela de 7 dias ainda tem a amostra antiga.
        const [used, unused] = [readsOf(), readsOf([row({ a: stats(0), b: stats(0) })])]
        mocks.read.mockClear()
        mocks.read.mockImplementation((input: Parameters<typeof used>[0]) => (Date.parse(input.from) >= START ? unused : used)(input))
        pass(DAY + HOUR)
        await tick()
        expect(monitor().wait).toMatchObject({ reason: "no_change" })
        expect(runs()).toHaveLength(1)
        // Só as operações e as versões da entrega são consultadas: o resto do projeto não conta.
        expect(mocks.read.mock.calls.length).toBeGreaterThan(0)
        for (const [input] of mocks.read.mock.calls) expect(input).toMatchObject({ operations: ["tasks.list.read"], tasks: [T1], environment: "production" })
        // Uma medição nova da própria entrega libera a análise.
        mocks.read.mockImplementation(used)
        pass(6 * HOUR + MINUTE)
        await tick()
        expect(runs()).toHaveLength(2)
    })

    it("sem conseguir ler o período novo, espera sem chamar a IA, mesmo com amostra antiga na janela", async () => {
        await activate({ frequencyDays: 1 })
        await tick()
        await vi.waitFor(() => expect(monitor().attempt).toBeNull())
        const used = readsOf()
        // Só a leitura do trecho novo falha; a da janela inteira responde com as medições antigas.
        mocks.read.mockImplementation((input: Parameters<typeof used>[0]) => {
            if (Date.parse(input.from) >= START) throw new Error("fonte fora")
            return used(input)
        })
        pass(DAY + HOUR)
        const [before, retryAt] = [calls(), new Date(Date.now() + 6 * HOUR)]
        await tick()
        expect(monitor()).toMatchObject({ wait: { reason: "evidence", message: expect.stringContaining("dados novos") }, nextAt: retryAt })
        expect(calls()).toBe(before)
        expect(runs()).toHaveLength(1)
        mocks.read.mockImplementation(used)
        pass(6 * HOUR + MINUTE)
        await tick()
        expect(runs()).toHaveLength(2)
    })

    it("depois de uma publicação reavalia no fim da observação, e novas publicações não adiam", async () => {
        await activate()
        await tick()
        await vi.waitFor(() => expect(monitor().attempt).toBeNull())
        pass(DAY)
        const published = new Date(Date.now() - HOUR).toISOString()
        mocks.scope.deliveries = [delivery({ publishedAt: new Date(START - 60 * DAY).toISOString(), lastPublishedAt: published })]
        await tick()
        const due = new Date(monitor().publication!.dueAt).getTime()
        expect(due).toBe(Math.ceil(Date.parse(published) / HOUR) * HOUR + 7 * DAY)
        pass(DAY)
        mocks.scope.deliveries = [delivery({ publishedAt: published, lastPublishedAt: new Date().toISOString() })]
        await tick()
        expect(new Date(monitor().publication!.dueAt).getTime()).toBe(due)
        expect(runs()).toHaveLength(1)
        vi.setSystemTime(due + MINUTE)
        await tick()
        expect(runs()).toHaveLength(2)
        expect(runs()[1]).toMatchObject({ trigger: { kind: "publication" } })
        expect(new Date(runs()[1]!.window.from).getTime()).toBeGreaterThanOrEqual(Date.parse(published))
    })
})

describe("execução única", () => {
    it("duas passadas simultâneas criam uma análise", async () => {
        await activate()
        await Promise.all([runPrognosticMonitor(), runPrognosticMonitor()])
        await settled()
        expect(runs()).toHaveLength(1)
        expect(calls()).toBe(1)
    })

    it("queda antes de criar a análise: a passada seguinte repete a mesma chave e o mesmo período", async () => {
        await activate()
        const create = vi.spyOn(prognosticDb.runs, "create").mockRejectedValueOnce(new Error("conexão perdida"))
        expect(await tick()).toContain("1 falha(s)")
        const { key, from } = monitor().attempt!
        expect(monitorDb.days.docs).toMatchObject([{ failures: 1 }])
        pass(HOUR)
        await tick()
        create.mockRestore()
        expect(runs()).toHaveLength(1)
        expect(runs()[0]).toMatchObject({ key, window: { from } })
    })

    it("queda depois de criar a análise: a passada seguinte só a acompanha", async () => {
        await activate()
        await tick()
        const run = runs()[0]!
        Object.assign(monitor(), { attempt: { key: run.key, at: new Date(), from: run.window.from, to: run.window.to, publicationAt: null, retryOf: null }, nextAt: new Date() })
        await tick()
        expect(runs()).toHaveLength(1)
        expect(monitor().attempt).toBeNull()
    })

    it("falha do motor ganha uma única nova tentativa e avisa na segunda", async () => {
        engine(() => new Error("motor fora"))
        await activate()
        await tick()
        await vi.waitFor(() => expect(monitor().attempt?.retryOf).toBe(String(runs()[0]!._id)))
        pass(MINUTE)
        await tick()
        await vi.waitFor(() => expect(monitor().wait).toMatchObject({ reason: "failure" }))
        expect(runs()).toHaveLength(2)
        expect(runs()[1]).toMatchObject({ retryOf: String(runs()[0]!._id) })
        pass(DAY)
        await tick()
        expect(runs()).toHaveLength(2)
        expect(monitor().notices).toMatchObject([{ kind: "failure" }])
    })

    it("a rotina ocupa só uma vaga e espera quando ela está em uso", async () => {
        await activate()
        prognosticDb.runs.docs.push({ _id: "outra", key: "outra", epicId: "outro", activeEpicId: "outro", activeSlot: 1, status: "analyzing", heartbeatAt: new Date(), applied: true })
        await tick()
        expect(monitor().wait).toMatchObject({ reason: "slots" })
        expect(runs()).toHaveLength(1)
    })
})

describe("decisões do dono durante a conferência", () => {
    it("pausar no meio da passada impede o disparo; retomar volta a avaliar", async () => {
        await activate()
        mocks.status.mockImplementationOnce(async (chosen: PrognosticSettings) => {
            await setMonitorPaused(EPIC, true, owner)
            return status()(chosen)
        })
        await tick()
        pass(HOUR)
        await tick()
        expect(runs()).toHaveLength(0)
        expect((await getMonitor(EPIC)).state).toBe("paused")
        await setMonitorPaused(EPIC, false, owner)
        await tick()
        expect(runs()).toHaveLength(1)
    })

    it("mudar a configuração depois da chave gravada descarta a decisão antiga", async () => {
        await activate()
        // A segunda leitura da cobrança é a conferência final, já com a chave gravada.
        mocks.pool.mockClear()
        mocks.pool.mockImplementation(async () => {
            if (mocks.pool.mock.calls.length === 2) await saveMonitor(EPIC, { config: config({ observation: "14d" }) }, owner)
            return [{ id: "k1", name: "Principal", apiKey: "segredo-1" }]
        })
        await tick()
        expect(runs()).toHaveLength(0)
        pass(10 * MINUTE)
        await tick()
        expect(runs()).toHaveLength(1)
        const { from, to } = runs()[0]!.window
        expect(new Date(to).getTime() - new Date(from).getTime()).toBe(14 * DAY)
    })

    it("arquivar o épico desativa e nada mais roda", async () => {
        await activate()
        ;(Epic as unknown as { docs: Record<string, unknown>[] }).docs[0]!.status = "archived"
        await tick()
        expect(monitor().state).toBe("disabled")
        expect(runs()).toHaveLength(0)
        await expect(activate()).rejects.toMatchObject({ code: "EPIC_ARCHIVED" })
    })

    it("desativar guarda a configuração", async () => {
        await activate({ frequencyDays: 14 })
        await disableMonitor(EPIC, owner)
        expect(await getMonitor(EPIC)).toMatchObject({ state: "disabled", nextAt: null, config: { frequencyDays: 14 } })
        await expect(setMonitorPaused(EPIC, false, owner)).rejects.toMatchObject({ code: "MONITOR_DISABLED" })
    })
})

describe("cobrança e orçamento", () => {
    it("ativar exige a origem que o dono viu", async () => {
        await expect(saveMonitor(EPIC, { config: config() }, owner)).rejects.toMatchObject({ code: "BILLING_REQUIRED" })
        await expect(saveMonitor(EPIC, { config: config(), billing: "0".repeat(64) }, owner)).rejects.toMatchObject({ code: "BILLING_CHANGED" })
        const { billing } = await getMonitor(EPIC)
        await expect(saveMonitor(EPIC, { config: config({ monthlyUsd: null }), billing: billing!.fingerprint }, owner)).rejects.toMatchObject({ code: "INVALID_BUDGET" })
        expect(monitorDb.monitors.docs).toHaveLength(0)
    })

    it("chave trocada: não gasta, avisa uma vez e só volta com nova autorização", async () => {
        await activate()
        mocks.pool.mockResolvedValue([{ id: "k1", name: "Principal", apiKey: "segredo-2" }])
        await tick()
        pass(DAY)
        await tick()
        expect(runs()).toHaveLength(0)
        expect(monitor()).toMatchObject({ wait: { reason: "billing" }, nextAt: null, notices: [{ kind: "billing" }] })
        const { billing, authorized } = await getMonitor(EPIC)
        expect(authorized).toBe(false)
        await authorizeMonitor(EPIC, billing!.fingerprint, owner)
        await tick()
        expect(runs()).toHaveLength(1)
    })

    it("cobrança trocada no último instante não cria a análise", async () => {
        await activate()
        mocks.pool.mockResolvedValueOnce([{ id: "k1", name: "Principal", apiKey: "segredo-1" }]).mockResolvedValue([{ id: "k1", name: "Principal", apiKey: "segredo-2" }])
        await tick()
        expect(runs()).toHaveLength(0)
        expect(monitor().wait).toMatchObject({ reason: "billing" })
    })

    it.each([1, 2])("falha passageira ao ler a cobrança (leitura %i) mantém a autorização e é conferida de novo sozinha", async (failing) => {
        await activate()
        const authorization = monitor().billing
        mocks.pool.mockClear()
        mocks.pool.mockImplementation(async () => {
            if (mocks.pool.mock.calls.length === failing) throw new Error("banco fora")
            return [{ id: "k1", name: "Principal", apiKey: "segredo-1" }]
        })
        await tick()
        expect(runs()).toHaveLength(0)
        expect(monitor()).toMatchObject({ billing: authorization, wait: { reason: "engine" }, notices: [], nextAt: new Date(START + 5 * MINUTE) })
        pass(5 * MINUTE)
        await tick()
        expect(runs()).toHaveLength(1)
    })

    it("teto alterado durante a coleta: a análise não começa com o orçamento conferido por outro valor", async () => {
        await activate({ monthlyUsd: 2 })
        const raised = limited({ limits: { ...settings().limits, maxCostUsd: 10 } })
        const read = readsOf()
        let saved = false
        mocks.read.mockImplementation(async (...args: Parameters<typeof read>) => {
            if (!saved) {
                saved = true
                await saveAgentSettings(raised, owner)
            }
            return read(...args)
        })
        await tick()
        expect(runs()).toHaveLength(0)
        pass(HOUR)
        await tick()
        expect(runs()).toHaveLength(0)
        expect(monitor().wait).toMatchObject({ reason: "budget" })
    })

    it("a nova tentativa repete a configuração congelada; o padrão novo só vale no ciclo seguinte", async () => {
        engine(() => new Error("motor fora"))
        await activate()
        await tick()
        await vi.waitFor(() => expect(monitor().attempt?.retryOf).toBeTruthy())
        // O padrão novo não caberia no orçamento: a tentativa é conferida e feita com o antigo.
        await saveAgentSettings(limited({ opex: { provider: "gemini", model: "gemini-flash", variant: null }, limits: { ...settings().limits, maxCostUsd: 90 } }), owner)
        engine()
        pass(MINUTE)
        await tick()
        expect(runs()).toHaveLength(2)
        expect(runs()[1]!.config).toEqual(runs()[0]!.config)
        await vi.waitFor(() => expect(monitor().attempt).toBeNull())
        pass(8 * DAY)
        await tick()
        expect(runs()[2]!.config.settings.opex.model).toBe("gemini-flash")
    })

    describe("origem trocada com uma nova tentativa pendente", () => {
        const host = () => limited({ engine: "opencode" })
        const interrupted = async () => {
            engine(() => new Error("motor fora"))
            await activate()
            await tick()
            await vi.waitFor(() => expect(monitor().attempt?.retryOf).toBeTruthy())
            engine()
            mocks.openOpex.mockClear()
            await saveAgentSettings(host(), owner)
            mocks.status.mockImplementation(async (chosen: PrognosticSettings) => status({ providerLabel: chosen.engine === "opencode" ? "Anthropic" : "Gemini" })(chosen))
        }

        it("a tela mostra as duas origens; autorizar a nova encerra a tentativa e o ciclo seguinte roda com ela", async () => {
            await interrupted()
            const dto = await getMonitor(EPIC)
            expect(dto).toMatchObject({ authorized: false, billing: { kind: "host" }, engine: { providerLabel: "Anthropic" }, retry: { providerLabel: "Gemini" } })
            await authorizeMonitor(EPIC, dto.billing!.fingerprint, owner)
            pass(MINUTE)
            await tick()
            expect(runs()).toHaveLength(1)
            expect(calls()).toBe(0)
            expect(monitor()).toMatchObject({ attempt: null, wait: { reason: "failure", message: expect.stringContaining("nova tentativa foi encerrada") }, notices: [{ kind: "failure" }] })
            expect(await getMonitor(EPIC)).toMatchObject({ authorized: true, retry: null })
            vi.setSystemTime(new Date(monitor().nextAt!).getTime() + MINUTE)
            await tick()
            expect(runs()).toHaveLength(2)
            expect(runs()[1]).toMatchObject({ retryOf: null, config: { settings: { engine: "opencode" } } })
            expect(mocks.openOpex).not.toHaveBeenCalled()
        })

        it("sem autorizar a nova, a tentativa ainda roda com a origem autorizada", async () => {
            await interrupted()
            pass(MINUTE)
            await tick()
            expect(runs()).toHaveLength(2)
            expect(runs()[1]!.config.settings.engine).toBe("opex")
            expect(mocks.openHost).not.toHaveBeenCalled()
        })

        it("falha passageira ao ler a cobrança não encerra a tentativa; passadas 24 h, encerra", async () => {
            await interrupted()
            mocks.pool.mockRejectedValue(new Error("banco fora"))
            pass(MINUTE)
            await tick()
            expect(monitor()).toMatchObject({ attempt: { retryOf: String(runs()[0]!._id) }, wait: { reason: "engine" } })
            pass(DAY)
            await tick()
            expect(monitor()).toMatchObject({ attempt: null, wait: { reason: "failure" } })
            expect(runs()).toHaveLength(1)
        })
    })

    it("um aviso que já saiu da lista visível não é dado de novo", async () => {
        await activate()
        const notice = (key: string) => ({ key, kind: "regression" as const, title: "Regressão", message: "", severity: "high" as const, runId: null, findingId: null })
        expect(await addNotices(EPIC, [notice("primeiro"), notice("primeiro")])).toBe(1)
        for (let index = 0; index < 50; index++) await addNotices(EPIC, [notice(`outro-${index}`)])
        expect(monitor().notices).toHaveLength(50)
        expect(monitor().notices.some(({ key }) => key === "primeiro")).toBe(false)
        mocks.publish.mockClear()
        expect(await addNotices(EPIC, [notice("primeiro")])).toBe(0)
        expect(mocks.publish).not.toHaveBeenCalled()
    })

    it("só o modelo mudou na mesma origem: o próximo ciclo usa o novo; a análise feita não muda", async () => {
        await activate()
        await tick()
        await saveAgentSettings(limited({ opex: { provider: "gemini", model: "gemini-flash", variant: null } }), owner)
        pass(8 * DAY)
        await tick()
        expect(runs().map(({ config: { settings: used } }) => used.opex.model)).toEqual(["gemini-pro", "gemini-flash"])
    })

    it("motor fixado no épico não segue o padrão e o outro motor nunca é chamado", async () => {
        await saveEpicSettings(EPIC, limited({ engine: "opencode" }), owner)
        const dto = await activate({ monthlyUsd: null })
        expect(dto).toMatchObject({ usdRequired: false, billing: { kind: "host", warning: expect.stringContaining("créditos extras") } })
        await tick()
        expect(mocks.openHost).toHaveBeenCalledTimes(1)
        expect(mocks.openOpex).not.toHaveBeenCalled()
    })

    it("cota esgotada espera a renovação, sem trocar de motor", async () => {
        await activate()
        const resetsAt = new Date(START + 3 * HOUR).toISOString()
        mocks.status.mockImplementation(status({ ok: false, reason: "Cota esgotada", consumption: { origin: "Conta", quota: { state: "exhausted", message: "Cota esgotada", windows: [{ label: "5h", percentUsed: 100, resetsAt }] }, pricing: { known: true, message: "" } } }))
        await tick()
        expect(monitor()).toMatchObject({ wait: { reason: "quota" }, nextAt: new Date(resetsAt) })
        expect(calls()).toBe(0)
    })

    it("orçamento sem espaço para o pior caso espera o mês seguinte; a análise manual não entra na conta", async () => {
        const manual = await startRun({ key: "clique-manual", epicId: EPIC, taskIds: [], period: "7d" }, owner)
        expect(manual.created).toBe(true)
        await settled()
        pass(2 * DAY)
        await activate({ monthlyUsd: 2, frequencyDays: 1 })
        expect((await getMonitor(EPIC)).spend).toMatchObject({ runs: 0, usd: 0 })
        await tick()
        expect(runs()).toHaveLength(2)
        await vi.waitFor(() => expect(monitor().attempt).toBeNull())
        pass(2 * DAY)
        await tick()
        expect(runs()).toHaveLength(2)
        expect(monitor()).toMatchObject({ wait: { reason: "budget" }, nextAt: new Date("2027-01-01T03:00:00.000Z") })
    })

    it("nenhum segredo sai em tela, auditoria, evento ou banco", async () => {
        const dto = await activate()
        await tick()
        const all = JSON.stringify([dto, mocks.audit.mock.calls, mocks.publish.mock.calls, monitorDb.monitors.docs, runs()])
        expect(all).not.toContain("segredo-1")
    })
})
