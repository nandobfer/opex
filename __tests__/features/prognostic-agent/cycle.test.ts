import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { EngineInput, EngineSession } from "@/features/prognostic-agent/server/engines/types"
import type { DeliveryScopeDto, LinkCandidateDto } from "@/features/prognostic-agent/types"

/**
 * Ciclo de uma análise: disparo, coleta sem IA, motor, validação, cancelamento, queda e nova tentativa (OPE-277). O banco fica em
 * memória com os índices únicos do modelo; o motor é controlado pelo teste.
 */

const mocks = vi.hoisted(() => ({
    publish: vi.fn(async (..._args: unknown[]) => undefined),
    audit: vi.fn(async (_entry: Record<string, unknown>) => undefined),
    read: vi.fn(),
    openOpex: vi.fn(),
    openHost: vi.fn(),
    status: vi.fn(),
    revoke: vi.fn(async (..._args: unknown[]) => true),
    scope: { deliveries: [] as unknown[], links: [] as unknown[] },
    nodes: new Map<string, unknown>(),
    log: vi.fn(),
}))

vi.mock("@/lib/logger", () => {
    const log = { info: mocks.log, warn: mocks.log, error: mocks.log, debug: mocks.log }
    return { logger: log, loggerFor: () => log }
})

vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(async () => undefined), recordAudit: mocks.audit, AcaoAuditoria: { CRIAR: "CRIAR", ATUALIZAR: "ATUALIZAR", EXCLUIR: "EXCLUIR", EXECUTAR: "EXECUTAR", ABORTAR: "ABORTAR" } }))
vi.mock("@/lib/pusher/channels", () => ({ publishAppEvent: mocks.publish }))
vi.mock("@/lib/db/models/Prognostic", async () => (await import("../../helpers/prognostic")).prognosticModels())
vi.mock("@/lib/db/models/DevTask", async () => ({ DevTask: (await import("../../helpers/memory-model")).memoryModel() }))
vi.mock("@/lib/db/models/Epic", async () => {
    const { memoryModel } = await import("../../helpers/memory-model")
    return { Epic: memoryModel(), TaskDependency: memoryModel(), TaskDelivery: memoryModel() }
})
vi.mock("@/features/epics/server/states", () => ({ loadNodeStates: async () => mocks.nodes }))
vi.mock("@/features/observability/server/contract", () => ({ runObservabilityRead: mocks.read }))
vi.mock("@/features/observability/server/grants", () => ({ revokeObservabilityGrant: mocks.revoke }))
vi.mock("@/features/prognostic-agent/server/scope", async (original) => ({
    ...(await original<typeof import("@/features/prognostic-agent/server/scope")>()),
    loadEpicRef: async (id: string) => ({ id, code: "OPE-9", title: "Épico", color: "#fff", icon: "layers", status: "active" }),
    epicRefs: async () => new Map(),
    loadEpicScope: async () => ({ deliveries: mocks.scope.deliveries, projects: new Map([["opex", {}]]), observed: 1 }),
    loadLinks: async () => mocks.scope.links,
    loadDependents: async () => ({}),
}))
vi.mock("@/features/prognostic-agent/server/consumption", () => ({ engineStatus: mocks.status }))
vi.mock("@/features/prognostic-agent/server/costs", () => ({ opexRunCost: async () => ({ tableUsd: 0.2, effectiveUsd: 0.2, estimatedUsd: null, note: null }), hostRunCost: (usd: number) => ({ tableUsd: null, effectiveUsd: null, estimatedUsd: usd, note: "Estimativa." }) }))
vi.mock("@/features/prognostic-agent/server/engines/opex", () => ({ openOpexEngine: mocks.openOpex }))
vi.mock("@/features/prognostic-agent/server/engines/opencode", () => ({ openOpencodeEngine: mocks.openHost }))

import { Epic } from "@/lib/db/models/Epic"
import type { IPrognosticHealth, IPrognosticRun } from "@/lib/db/models/Prognostic"
import { HEARTBEAT_STALE_MS } from "@/features/prognostic-agent/constants"
import type { PrognosticSettings, StartRunData } from "@/features/prognostic-agent/schemas"
import { StopError } from "@/features/prognostic-agent/server/engines/types"
import { taskKey } from "@/features/epics/keys"
import { listCycles } from "@/features/prognostic-agent/server/cycles"
import { loadEvolution } from "@/features/prognostic-agent/server/evolution"
import { previewRun } from "@/features/prognostic-agent/server/plan"
import { cancelRun, getRun, retryRun, startRun } from "@/features/prognostic-agent/server/runs"
import { saveAgentSettings, saveEpicSettings } from "@/features/prognostic-agent/server/settings"
import { interruptStale, runPrognosticSweep } from "@/features/prognostic-agent/server/sweep"
import { delivery, EPIC, findingInput, link, objectId, prognosticDb, proposalInput, readsOf, reportText, resetPrognostic, row, settings, stats, T1, T2 } from "../../helpers/prognostic"

const owner = { id: "dono", name: "Dono" } as Parameters<typeof startRun>[1]
let clicks = 0
const request = (change: Partial<StartRunData> = {}): StartRunData => ({ key: `clique-${++clicks}`, epicId: EPIC, taskIds: [], period: "7d", ...change })
const doc = (id: string) => prognosticDb.runs.docs.find(({ _id }) => _id === id) as unknown as IPrognosticRun
const healthOf = (taskId: string) => prognosticDb.health.docs.find((item) => item.taskId === taskId) as unknown as IPrognosticHealth | undefined
const settled = (id: string) => vi.waitFor(() => expect(doc(id).applied).toBe(true))
/** A taxa de erro da entrega é o fato citado pelos relatórios destes testes. */
const errorRate = () => (prognosticDb.evidence.docs.find(({ metric, taskId }) => metric === "error_rate" && taskId === T1) as { seq: number } | undefined)?.seq ?? 0
const cited = () => [{ id: `F${errorRate()}`, reading: "up" as const }]
const goodReport = () => reportText({ findings: [findingInput({ facts: cited() })] })

/** Motor que devolve as respostas em ordem; cada uma conta um passo. */
function engineAnswers(...answers: (string | (() => string) | Error)[]) {
    const asked: string[] = []
    const open = async (input: EngineInput): Promise<EngineSession> => ({
        ask: async (text) => {
            asked.push(text)
            await input.beginCall()
            await input.onUsage({ inputTokens: 100, outputTokens: 20, cachedTokens: 0, reasoningTokens: 0, totalTokens: 120, reportedUsd: 0.01 })
            await input.endCall()
            const answer = answers.shift()
            if (answer instanceof Error) throw answer
            return typeof answer === "function" ? answer() : (answer ?? "")
        },
        close: async () => undefined,
    })
    mocks.openOpex.mockImplementation(open)
    mocks.openHost.mockImplementation(open)
    return asked
}

/** Motor preso até o teste liberar ou a análise ser encerrada. */
function engineWaiting({ ignoresCancel = false } = {}) {
    let release!: (text: string) => void
    const answer = new Promise<string>((resolve) => (release = resolve))
    const state = { input: null as EngineInput | null, release: (text: string) => release(text) }
    mocks.openOpex.mockImplementation(async (input: EngineInput) => {
        state.input = input
        return {
            ask: async () => {
                await input.beginCall()
                return ignoresCancel ? answer : Promise.race([answer, new Promise<string>((_, reject) => input.signal.addEventListener("abort", () => reject(input.signal.reason as Error)))])
            },
            close: async () => undefined,
        }
    })
    return state
}

/** Já com a chamada ao modelo registrada. */
const analyzing = (id: string) => vi.waitFor(() => expect(doc(id)).toMatchObject({ status: "analyzing", calls: { started: 1, settled: 0 } }))
const ready = async (chosen: PrognosticSettings) => ({ ok: true, reason: null, providerLabel: "Gemini", modelLabel: "Modelo", limits: chosen.limits, consumption: { origin: "Chave", quota: { state: "ok", message: "", windows: [] }, pricing: { known: true, message: "" } } })

beforeEach(async () => {
    vi.clearAllMocks()
    resetPrognostic()
    mocks.nodes.clear()
    mocks.scope.deliveries = [delivery()] satisfies DeliveryScopeDto[]
    mocks.scope.links = [link()] satisfies LinkCandidateDto[]
    mocks.read.mockImplementation(readsOf())
    mocks.status.mockImplementation(ready)
    const epics = Epic as unknown as { docs: Record<string, unknown>[] }
    epics.docs.splice(0, Infinity, { _id: "e", taskId: EPIC })
    await saveAgentSettings(settings(), owner)
    mocks.audit.mockClear()
})
afterEach(() => void vi.useRealTimers())

describe("análise completa", () => {
    it("coleta, analisa, valida e aplica o resultado, com custo, saúde e propostas", async () => {
        const asked = engineAnswers(goodReport)
        const { id } = await startRun(request(), owner)
        await settled(id)

        const run = await getRun(id)
        expect(run).toMatchObject({ status: "completed", appVersion: expect.any(String), author: "Dono", usage: { totalTokens: 120, steps: 1 }, cost: { effectiveUsd: 0.2 }, canCancel: false, canRetry: false })
        expect(run.stages.map(({ outcome }) => outcome)).toEqual(["ok", "ok", "ok"])
        expect(run.report?.findings[0]).toMatchObject({ code: "OPE-1", confidence: "high" })
        expect(run.facts.find(({ id: fact }) => fact === run.report?.findings[0]?.facts[0])).toMatchObject({ value: 0.08, denominator: 1_000, reference: { value: 0.005 }, taskId: T1 })
        expect(run.proposalsList).toHaveLength(1)
        expect(healthOf(T1)).toMatchObject({ result: { state: "problem", runId: id }, lastAttempt: { status: "completed" } })
        expect(asked[0]).toContain("F1")
        // Vaga liberada: o épico pode ser analisado de novo.
        expect(doc(id)).not.toHaveProperty("activeEpicId")
        expect(mocks.audit.mock.calls.map(([entry]) => entry.acao)).toEqual(["EXECUTAR", "ATUALIZAR"])
        expect(mocks.publish).toHaveBeenCalledWith("prognostic-health-updated", { epicId: EPIC })
    })

    it("a leitura fica restrita aos projetos, à produção e ao período da análise", async () => {
        engineAnswers(goodReport)
        const { id } = await startRun(request(), owner)
        await settled(id)
        const { window } = doc(id)
        for (const [, scope] of mocks.read.mock.calls) expect(scope).toEqual({ kind: "grant", id, projects: ["opex"], environments: ["production"], from: window.previousFrom.getTime(), to: window.to.getTime() })
    })

    it("a mesma sugestão em outra análise não abre uma segunda proposta, e cada análise mostra o próprio achado e a própria meta", async () => {
        engineAnswers(goodReport, () => reportText({ findings: [findingInput({ facts: [{ id: "F999", reading: "up" }] }), findingInput({ title: "Falha ao filtrar a lista", facts: cited() })], proposals: [proposalInput({ title: "Corrigir a falha da lista!", findings: [2], expectedResult: "Sem falhas ao filtrar." })] }), () => reportText({ findings: [findingInput({ facts: [{ id: "F999", reading: "up" }] }), findingInput({ title: "Falha ao filtrar a lista", facts: cited() })], proposals: [proposalInput({ title: "Corrigir a falha da lista!", findings: [2], expectedResult: "Sem falhas ao filtrar." })] }))
        const first = await startRun(request(), owner)
        await settled(first.id)
        const second = await startRun(request(), owner)
        await settled(second.id)
        expect(prognosticDb.proposals.docs).toHaveLength(1)
        expect(prognosticDb.proposals.docs[0]).toMatchObject({ runId: first.id, seenIn: [second.id], status: "open", findings: ["A1"], latest: { runId: second.id, findings: ["A2"], expectedResult: "Sem falhas ao filtrar.", appVersion: doc(second.id).appVersion } })
        const [before, after] = await Promise.all([getRun(first.id), getRun(second.id)])
        expect(before.proposalsList).toEqual([expect.objectContaining({ findings: ["A1"], expectedResult: "Taxa de erro abaixo de 1%.", runId: first.id })])
        expect(after.proposalsList).toEqual([expect.objectContaining({ id: before.proposalsList[0]!.id, findings: ["A2"], expectedResult: "Sem falhas ao filtrar.", runId: first.id, seenIn: [second.id] })])
        expect(after.report?.findings.find(({ id }) => id === "A2")?.title).toBe("Falha ao filtrar a lista")
    })
})

describe("sem evidência suficiente", () => {
    it("termina sem usar IA, diz o que falta e mantém o último resultado", async () => {
        engineAnswers(goodReport)
        const first = await startRun(request(), owner)
        await settled(first.id)
        mocks.openOpex.mockClear()
        mocks.read.mockImplementation(readsOf([row({ a: stats(3), b: stats(3) })]))

        const { id } = await startRun(request(), owner)
        await settled(id)
        const run = await getRun(id)
        expect(run).toMatchObject({ status: "no_evidence", report: null, usage: { totalTokens: 0 }, cost: { effectiveUsd: 0 }, canRetry: true })
        expect(run.checks[0]?.missing.map(({ code }) => code)).toContain("sample")
        expect(mocks.openOpex).not.toHaveBeenCalled()
        expect(healthOf(T1)).toMatchObject({ result: { runId: first.id, state: "problem" }, lastAttempt: { runId: id, status: "no_evidence" } })
    })
})

describe("disparo", () => {
    it("clicar de novo devolve a mesma análise, sem segunda execução", async () => {
        const engine = engineWaiting()
        const input = request()
        const [a, b] = await Promise.all([startRun(input, owner), startRun(input, owner)])
        const c = await startRun(input, owner)
        expect(new Set([a.id, b.id, c.id]).size).toBe(1)
        expect([a, b, c].filter(({ created }) => created)).toHaveLength(1)
        await analyzing(a.id)
        expect(mocks.openOpex).toHaveBeenCalledTimes(1)
        engine.release(goodReport())
        await settled(a.id)
    })

    it("um épico tem uma análise por vez, com o caminho para a que já roda; duas ocupam as vagas", async () => {
        engineWaiting()
        const first = await startRun(request(), owner)
        await expect(startRun(request(), owner)).rejects.toMatchObject({ code: "RUN_ACTIVE", details: { runId: first.id } })
        expect((await previewRun({ epicId: EPIC, taskIds: [], period: "7d" })).activeRun?.id).toBe(first.id)
        const second = await startRun(request({ epicId: objectId(20) }), owner)
        await expect(startRun(request({ epicId: objectId(21) }), owner)).rejects.toMatchObject({ code: "RUNS_FULL" })
        for (const { id } of [first, second]) {
            await cancelRun(id, owner)
            await settled(id)
        }
    })

    it("recusa entrega de fora, não publicada e motor indisponível, sem criar análise", async () => {
        mocks.scope.deliveries = [delivery(), delivery({ taskId: T2, code: "OPE-2", selectable: false, publishedAt: null, reason: "Ainda não há registro desta entrega em produção." })]
        await expect(startRun(request({ taskIds: [objectId(50)] }), owner)).rejects.toMatchObject({ code: "INVALID_SCOPE" })
        await expect(startRun(request({ taskIds: [T2] }), owner)).rejects.toMatchObject({ code: "INVALID_SCOPE" })
        mocks.status.mockResolvedValue({ ok: false, reason: 'A cota "5h" acabou.', consumption: {}, providerLabel: "", modelLabel: "" })
        await expect(startRun(request(), owner)).rejects.toMatchObject({ code: "ENGINE_BLOCKED", message: 'A cota "5h" acabou.' })
        expect(prognosticDb.runs.docs).toHaveLength(0)
    })

    it("o épico inteiro leva as publicadas e registra as que ficaram de fora com o motivo", async () => {
        engineAnswers(goodReport)
        mocks.scope.deliveries = [delivery(), delivery({ taskId: T2, code: "OPE-2", selectable: false, publishedAt: null, reason: "Sem produção." })]
        const { id } = await startRun(request(), owner)
        await settled(id)
        expect(doc(id).scope).toMatchObject({ whole: true, deliveries: [{ code: "OPE-1" }], excluded: [{ code: "OPE-2", reason: "Sem produção." }] })
        expect(healthOf(T2)).toBeUndefined()
    })
})

describe("configuração congelada", () => {
    it("vale a desta análise, depois a do épico, depois a do agente; mudar depois não altera a que já rodou", async () => {
        engineAnswers(goodReport, goodReport, goodReport)
        const start = async (change: Partial<StartRunData> = {}) => {
            const { id } = await startRun(request(change), owner)
            await settled(id)
            return id
        }
        const agent = await start()
        await saveEpicSettings(EPIC, settings({ engine: "opencode" }), owner)
        const epic = await start()
        const single = await start({ settings: settings({ readCode: true }) })
        expect([agent, epic, single].map((id) => [doc(id).config.source, doc(id).config.settings.engine])).toEqual([
            ["agent", "opex"],
            ["epic", "opencode"],
            ["run", "opex"],
        ])
        expect(mocks.openHost).toHaveBeenCalledTimes(1)
        // Custo do host é só estimativa, nunca valor efetivo.
        expect(doc(epic).cost).toMatchObject({ effectiveUsd: null, estimatedUsd: 0.01 })
        await saveAgentSettings(settings({ opex: { provider: "openai", model: "outro", variant: null } }), owner)
        expect(doc(agent).config.model).toBe("gemini-pro")
    })
})

describe("cancelamento e resultado tardio", () => {
    it("cancelar interrompe o motor e a resposta que chega depois não publica nada", async () => {
        engineAnswers(goodReport)
        const before = await startRun(request(), owner)
        await settled(before.id)
        const engine = engineWaiting({ ignoresCancel: true })
        const { id } = await startRun(request(), owner)
        await analyzing(id)
        const cancelled = await cancelRun(id, owner)
        expect(cancelled).toMatchObject({ status: "cancelled", canRetry: true })
        expect(engine.input?.signal.aborted).toBe(true)

        engine.release(goodReport())
        await settled(id)
        expect(doc(id)).toMatchObject({ status: "cancelled", report: null, proposals: [] })
        expect(healthOf(T1)).toMatchObject({ result: { runId: before.id }, lastAttempt: { runId: id, status: "cancelled" } })
        expect(prognosticDb.proposals.docs[0]).toMatchObject({ seenIn: [] })
        // Cancelar de novo não muda nada nem gera outra auditoria.
        const audits = mocks.audit.mock.calls.length
        expect((await cancelRun(id, owner)).status).toBe("cancelled")
        expect(mocks.audit).toHaveBeenCalledTimes(audits)
    })

    it("o consumo que já aconteceu continua somado depois do cancelamento", async () => {
        const engine = engineWaiting()
        const { id } = await startRun(request(), owner)
        await analyzing(id)
        await cancelRun(id, owner)
        await engine.input!.onUsage({ inputTokens: 10, outputTokens: 5, cachedTokens: 0, reasoningTokens: 0, totalTokens: 15, reportedUsd: 0 })
        await settled(id)
        expect(doc(id).usage.totalTokens).toBe(15)
    })

    it("chamada enviada sem consumo confirmado deixa o custo desconhecido; zero só sem envio nenhum", async () => {
        engineWaiting()
        const sent = await startRun(request(), owner)
        await analyzing(sent.id)
        await cancelRun(sent.id, owner)
        await settled(sent.id)
        expect(doc(sent.id)).toMatchObject({ usage: { steps: 0 }, cost: { tableUsd: null, effectiveUsd: null, note: expect.stringContaining("desconhecido") } })

        mocks.openOpex.mockRejectedValue(new StopError("engine", "Sem conexão."))
        const never = await startRun(request(), owner)
        await settled(never.id)
        expect(doc(never.id)).toMatchObject({ status: "failed", cost: { tableUsd: 0, effectiveUsd: 0, note: "Nenhum uso de IA." } })
    })
})

describe("coleta interrompida", () => {
    it.each([
        ["cancelada", async (id: string) => void (await cancelRun(id, owner))],
        ["interrompida", async () => void (await interruptStale(new Date(Date.now() + HEARTBEAT_STALE_MS + 1_000)))],
    ] as const)("%s na segunda entrega, a primeira continua examinada no grafo e a segunda não", async (status, end) => {
        mocks.scope.deliveries = [delivery(), delivery({ taskId: T2, code: "OPE-2" })]
        mocks.scope.links = [link(), link({ taskId: T2, operation: "tasks.board.read" })]
        const read = readsOf()
        let release!: () => void
        const held = new Promise<void>((resolve) => (release = resolve))
        const second = vi.fn()
        mocks.read.mockImplementation(async (input: Parameters<typeof read>[0] & { tasks?: string[] }) => {
            if (input.tasks?.includes(T2)) {
                second()
                await held
            }
            return read(input)
        })
        const analysis = async () => (await loadEvolution(EPIC, [T1, T2])).analyses[0]
        const examined = { taskIds: [T1], uncheckedIds: [T2] }

        const { id } = await startRun(request(), owner)
        await vi.waitFor(() => expect(second).toHaveBeenCalled())
        expect(await analysis()).toMatchObject({ status: "collecting", ...examined })
        await end(id)
        // A leitura da segunda ainda responde, mas a análise já terminou.
        release()
        await settled(id)
        expect(await analysis()).toMatchObject({ status: status === "cancelada" ? "cancelled" : "interrupted", ...examined })
        expect(doc(id).steps.map(({ label }) => label).filter((label) => label.startsWith("OPE-"))).toEqual(["OPE-1: com base para avaliar"])
        expect(mocks.openOpex).not.toHaveBeenCalled()
    })

    it("a conferência já está gravada quando o passo dela é avisado", async () => {
        engineAnswers(goodReport)
        const saved: number[] = []
        mocks.publish.mockImplementation(async (event) => {
            const run = prognosticDb.runs.docs[0] as unknown as IPrognosticRun
            if (event === "prognostic-run-updated" && run.steps.at(-1)?.label.startsWith("OPE-1:")) saved.push(run.checks.length)
            return undefined
        })
        const { id } = await startRun(request(), owner)
        await settled(id)
        mocks.publish.mockImplementation(async () => undefined)
        expect(saved[0]).toBe(1)
    })
})

describe("falha, limite e nova tentativa", () => {
    it("o limite encerra com o motivo e a nova tentativa repete recorte, período e configuração", async () => {
        engineAnswers(new StopError("limit", "A análise chegou ao limite de 30 passos."), goodReport)
        const { id } = await startRun(request({ settings: settings({ instructions: "Olhe a lista." }) }), owner)
        await settled(id)
        const failed = await getRun(id)
        expect(failed).toMatchObject({ status: "failed", message: "A análise chegou ao limite de 30 passos.", failedStage: "analyzing", canRetry: true })
        expect(prognosticDb.health.docs[0]).toMatchObject({ result: null, lastAttempt: { status: "failed" } })

        const next = await retryRun(id, "tentativa-1", owner)
        expect((await retryRun(id, "tentativa-1", owner)).id).toBe(next.id)
        await settled(next.id)
        expect(doc(next.id)).toMatchObject({ status: "completed", retryOf: id, config: { settings: { instructions: "Olhe a lista." } } })
        expect(doc(next.id).window.to).toEqual(doc(id).window.to)
        expect(await retryRun(id, "tentativa-2", owner)).toEqual({ id: next.id, created: false })
        await expect(retryRun(next.id, "tentativa-3", owner)).rejects.toMatchObject({ code: "NOT_RETRYABLE" })
        expect((await getRun(id)).retriedBy).toBe(next.id)
    })

    it("duas abas tentam de novo ao mesmo tempo: a que chega depois do fim da primeira recebe a mesma tentativa", async () => {
        engineAnswers(new StopError("limit", "Limite."), goodReport, goodReport)
        const { id } = await startRun(request(), owner)
        await settled(id)
        let release!: () => void
        const held = new Promise<void>((resolve) => (release = resolve))
        const before = mocks.status.mock.calls.length
        mocks.status.mockImplementationOnce(async (chosen: PrognosticSettings) => {
            await held
            return ready(chosen)
        })
        const slow = retryRun(id, "aba-2", owner)
        await vi.waitFor(() => expect(mocks.status.mock.calls.length).toBe(before + 1))
        const fast = await retryRun(id, "aba-1", owner)
        await settled(fast.id)
        release()
        expect(await slow).toEqual({ id: fast.id, created: false })
        expect(prognosticDb.runs.docs.filter(({ retryOf }) => retryOf === id)).toHaveLength(1)
    })

    it("a duração máxima interrompe o motor", async () => {
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] })
        const engine = engineWaiting()
        const { id } = await startRun(request({ settings: settings({ limits: { maxMinutes: 1, maxSteps: 30, maxTokens: 400_000, maxCostUsd: null } }) }), owner)
        for (let turn = 0; turn < 200 && !engine.input; turn++) await vi.advanceTimersByTimeAsync(1)
        await vi.advanceTimersByTimeAsync(60_000)
        vi.useRealTimers()
        await settled(id)
        expect(doc(id)).toMatchObject({ status: "failed", message: "A análise passou do limite de 1 minuto." })
    })

    it("relatório inválido tem uma única correção", async () => {
        const invalid = reportText({ findings: [findingInput({ facts: [{ id: "F999", reading: "up" }] })], proposals: [] })
        const asked = engineAnswers(invalid, goodReport)
        const fixed = await startRun(request(), owner)
        await settled(fixed.id)
        expect(doc(fixed.id).status).toBe("completed")
        expect(asked).toHaveLength(2)
        expect(asked[1]).toContain("F999")

        const again = engineAnswers(invalid, invalid, goodReport)
        const { id } = await startRun(request(), owner)
        await settled(id)
        expect(again).toHaveLength(2)
        expect(doc(id)).toMatchObject({ status: "failed", stage: "validating", report: null })
        expect(healthOf(T1)?.result?.runId).toBe(fixed.id)
    })

    it("erro inesperado não vaza o detalhe interno", async () => {
        engineAnswers(new Error("mongodb://usuario:senha@host"))
        const { id } = await startRun(request(), owner)
        await settled(id)
        expect(doc(id)).toMatchObject({ status: "failed", message: "A análise falhou por um erro interno. Tente de novo." })
        expect(JSON.stringify(doc(id).steps)).not.toContain("senha")
        expect(mocks.log).toHaveBeenCalledWith(expect.objectContaining({ errorKind: "Error", runId: id }), "[prognostic] falha inesperada na análise")
        expect(JSON.stringify(mocks.log.mock.calls)).not.toContain("senha")
    })
})

describe("queda do servidor", () => {
    it("sem batimento a análise vira interrompida, libera a vaga e recusa a resposta que ainda chegar", async () => {
        const engine = engineWaiting({ ignoresCancel: true })
        const { id } = await startRun(request(), owner)
        await analyzing(id)
        const stopped = new Date(Date.now() + HEARTBEAT_STALE_MS + 1_000)
        expect(await interruptStale(new Date())).toBe(0)
        expect(await interruptStale(stopped)).toBe(1)
        expect(doc(id)).toMatchObject({ status: "interrupted" })
        expect(doc(id)).not.toHaveProperty("activeSlot")
        engine.release(goodReport())
        await settled(id)
        expect(doc(id)).toMatchObject({ status: "interrupted", report: null })
        expect((await getRun(id)).canRetry).toBe(true)
    })

    it("a rotina refaz a limpeza que a queda deixou e aplica o que faltou", async () => {
        engineAnswers(goodReport)
        const { id } = await startRun(request(), owner)
        await settled(id)
        const found = prognosticDb.runs.docs[0]!
        Object.assign(found, { applied: false, finishedAt: new Date(Date.now() - 120_000), resources: { grantId: "g1", mcpName: null, sessionId: null, sessionRequestedAt: null, directory: null } })
        prognosticDb.health.docs.length = 0
        expect(await runPrognosticSweep()).toBe("0 análise(s) interrompida(s), 1 limpeza(s) refeita(s)")
        expect(mocks.revoke).toHaveBeenCalledWith("g1", `prognostic:${id}`)
        expect(found).toMatchObject({ applied: true, resources: { grantId: null } })
        expect(healthOf(T1)?.result?.runId).toBe(id)
        expect(prognosticDb.proposals.docs).toHaveLength(1)
        expect(await runPrognosticSweep()).toContain("0 limpeza(s)")
    })

    it("pendências que não saem não impedem a limpeza das mais novas", async () => {
        engineAnswers(goodReport)
        const { id } = await startRun(request(), owner)
        await settled(id)
        const base = prognosticDb.runs.docs[0]!
        const pending = (index: number, grantId: string) => ({ ...base, _id: objectId(900 + index), sweptAt: null, finishedAt: new Date(Date.now() - 600_000 + index * 1_000), resources: { grantId, mcpName: null, sessionId: null, sessionRequestedAt: null, directory: null } })
        prognosticDb.runs.docs.push(...Array.from({ length: 20 }, (_, index) => pending(index, "preso")), pending(20, "novo"))
        mocks.revoke.mockImplementation(async (grantId: string) => {
            if (grantId === "preso") throw new Error("fora do ar")
        })
        await runPrognosticSweep()
        expect(mocks.revoke).not.toHaveBeenCalledWith("novo", expect.anything())
        await runPrognosticSweep()
        expect(mocks.revoke).toHaveBeenCalledWith("novo", expect.anything())
    })
})

describe("reavaliação das correções (OPE-279)", () => {
    const [BEFORE, PROBLEM] = [stats(1_000, 5), stats(1_000, 80)]
    /** Primeira análise com um problema; a correção aprovada dela entrou em produção há dez dias. */
    const corrected = async ({ days = 10 } = {}) => {
        engineAnswers(goodReport, () => reportText({ findings: [], proposals: [] }), goodReport)
        const first = await startRun(request(), owner)
        await settled(first.id)
        Object.assign(prognosticDb.proposals.docs[0]!, { status: "accepted", createdTaskId: T2 })
        const at = new Date(Date.now() - days * 24 * 3_600_000).toISOString()
        mocks.scope.deliveries = [delivery(), delivery({ taskId: T2, code: "OPE-2", publishedAt: at, lastPublishedAt: at })]
        mocks.scope.links = [link(), link({ taskId: T2 })]
        return first.id
    }
    const reassess = async (after = BEFORE) => {
        mocks.read.mockImplementation(readsOf([row({ a: PROBLEM, b: after, verdict: "better" })]))
        const { id } = await startRun(request({ taskIds: [T1] }), owner)
        await settled(id)
        return doc(id)
    }

    it("mede depois da publicação contra a linha de base do achado e diz que voltou ao nível anterior", async () => {
        const first = await corrected()
        const run = await reassess()
        expect(run.comparisons).toMatchObject([{ key: `${first}:A1`, taskId: T1, result: "resolved", corrections: [{ code: "OPE-2" }], measures: [{ metric: "error_rate", before: { errors: 5 }, problem: { errors: 80 }, after: { errors: 5 } }] }])
        expect(run.status).toBe("completed")
    })

    it("sem melhora continua persistente, pior vira regressão, e as duas viram problema na entrega original", async () => {
        // Volume alto: com poucas medições, taxas iguais ainda são inconclusivas.
        mocks.read.mockImplementation(readsOf([row({ a: stats(100_000, 500), b: stats(100_000, 8_000) })]))
        await corrected()
        expect((await reassess(stats(100_000, 8_000))).comparisons).toMatchObject([{ result: "persistent" }])
        expect(healthOf(T1)).toMatchObject({ result: { state: "problem", reason: expect.stringContaining("Persistente") } })
        expect((await reassess(stats(100_000, 20_000))).comparisons).toMatchObject([{ result: "regression" }])
        expect(healthOf(T1)).toMatchObject({ result: { state: "problem" } })
    })

    it("poucas medições não provam nada, e correção fora do ar não entra", async () => {
        await corrected()
        expect((await reassess(stats(12))).comparisons).toMatchObject([{ result: "inconclusive" }])
        const correction = mocks.scope.deliveries[1] as DeliveryScopeDto
        Object.assign(correction, { publishedAt: null, lastPublishedAt: null, exposure: [] })
        expect((await reassess()).comparisons).toEqual([])
    })

    it("uma hora intensa depois da correção não é comparada com uma semana", async () => {
        await corrected({ days: 2 / 24 })
        const [comparison] = (await reassess()).comparisons ?? []
        expect(comparison).toMatchObject({ result: "inconclusive", measures: [{ result: "inconclusive", reason: expect.stringContaining("Tempos no ar diferentes: 168 h antes"), problem: { hours: 168 } }] })
        expect(comparison!.window!.hours).toBeLessThan(3)
    })

    it("depois de um rollback conta só o tempo no ar desde a volta", async () => {
        await corrected()
        const at = (days: number) => new Date(Date.now() - days * 24 * 3_600_000).toISOString()
        Object.assign(mocks.scope.deliveries[1] as DeliveryScopeDto, { lastPublishedAt: at(4), exposure: [{ from: at(10), to: at(6) }, { from: at(4), to: at(0) }] })
        expect((await reassess()).comparisons).toMatchObject([{ result: "inconclusive", measures: [{ reason: expect.stringContaining("Tempos no ar diferentes") }] }])
    })

    it.each([
        ["a primeira saiu do ar antes da segunda: só a segunda foi medida e o ciclo continua aberto", 15, false],
        ["a primeira continua nas versões da segunda: a medição vale para as duas e encerra o ciclo", 0, true],
    ])("duas correções do mesmo achado, %s", async (_, endedDaysAgo, closed) => {
        const first = await corrected()
        const T3 = objectId(3)
        prognosticDb.proposals.docs.push({ ...prognosticDb.proposals.docs[0]!, _id: "segunda", createdTaskId: T3 })
        const at = (days: number) => new Date(Date.now() - days * 24 * 3_600_000).toISOString()
        const second = { ...(mocks.scope.deliveries[1] as DeliveryScopeDto), taskId: T3, code: "OPE-3" }
        mocks.scope.deliveries = [delivery(), delivery({ taskId: T2, code: "OPE-2", publishedAt: at(20), lastPublishedAt: at(20), exposure: [{ from: at(20), to: at(endedDaysAgo) }] }), second]
        mocks.scope.links = [link(), link({ taskId: T2 }), link({ taskId: T3 })]
        for (const [id, code] of [[T2, "OPE-2"], [T3, "OPE-3"]] as const) mocks.nodes.set(taskKey(id), { task: { code, title: "Correção" }, proof: { delivered: true }, cancelled: false })

        const [comparison] = (await reassess()).comparisons ?? []
        expect(comparison).toMatchObject({ result: "resolved", measures: [{ after: { count: 1_000 } }] })
        expect(comparison!.corrections.map(({ code }) => code).sort()).toEqual(["OPE-2", "OPE-3"])
        expect([...comparison!.measures[0]!.corrections!].sort()).toEqual(closed ? [T2, T3] : [T3])
        expect((await listCycles(EPIC))[0]).toMatchObject({ runId: first, settled: closed })
        expect((await loadEvolution(EPIC, [T1, T2, T3])).cycles).toMatchObject([{ key: `cycle:${first}`, superseded: closed }, {}])
    })

    it("o que já foi resolvido e volta a piorar é regressão", async () => {
        await corrected()
        expect((await reassess()).comparisons).toMatchObject([{ result: "resolved" }])
        expect((await reassess(stats(1_000, 40))).comparisons).toMatchObject([{ result: "regression", reason: expect.stringContaining("depois de resolvido") }])
    })

    it("a linha de base não depende da observabilidade: vale a cópia guardada, e sem ela não há resultado inventado", async () => {
        const first = await corrected()
        // Análise antiga, sem a linha de base por operação: o fato citado dá o nível do achado, mas não o de antes dele.
        doc(first).baseline = undefined
        expect((await reassess()).comparisons).toMatchObject([{ result: "partial", measures: [{ problem: { errors: 80 } }] }])
        prognosticDb.evidence.docs.splice(0)
        expect((await reassess()).comparisons).toMatchObject([{ result: "inconclusive", measures: [] }])
    })

    it("o agente recebe o resultado calculado, sem poder mudá-lo", async () => {
        await corrected()
        const asked = engineAnswers(() => reportText({ findings: [], proposals: [] }))
        await reassess()
        expect(asked[0]).toContain("Resolvido | OPE-1")
    })
})
