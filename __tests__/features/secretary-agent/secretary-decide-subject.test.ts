import { beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_SECRETARY_SETTINGS, modelsInUse, secretarySettingsSchema, withSecretaryDefaults, type SecretarySettings } from "@/features/secretary-agent/schemas"

const mocks = vi.hoisted(() => ({ decide: vi.fn(), inference: vi.fn(), consumption: vi.fn(), usage: vi.fn() }))
vi.mock("@nandobfer/integracoes/modules/integrations/ia/ai/decide", () => ({ decide: mocks.decide }))
vi.mock("@/features/secretary-agent/server/ai", () => ({ secretaryInference: mocks.inference }))
vi.mock("@nandobfer/integracoes/modules/integrations/ia/models/AiConsumption", () => ({ AiConsumption: { aggregate: mocks.consumption } }))
vi.mock("@nandobfer/integracoes/modules/integrations/ia/models/AiUsageLog", () => ({ AiUsageLog: { aggregate: mocks.usage } }))

import { decideSubject } from "@/features/secretary-agent/server/decide-subject"
import { spentTodayUsd } from "@/features/secretary-agent/server/budget"
import { jevBandOf } from "@/features/secretary-agent/jev-subjects"

const MONEY = { id: "dinheiro", name: "Dinheiro", description: "pedidos de pix", examples: ["me empresta"] }
const WORK = { id: "trabalho", name: "Trabalho", description: "", examples: [] }

function settings(decision: Partial<SecretarySettings["decision"]["model"]>, subjects: Partial<SecretarySettings["criteria"]["subjects"]>): SecretarySettings {
    return {
        ...DEFAULT_SECRETARY_SETTINGS,
        main: { ...DEFAULT_SECRETARY_SETTINGS.main, provider: "opencode-go", model: "m" },
        decision: { model: { ...DEFAULT_SECRETARY_SETTINGS.decision.model, ...decision } },
        criteria: { ...DEFAULT_SECRETARY_SETTINGS.criteria, subjects: { ...DEFAULT_SECRETARY_SETTINGS.criteria.subjects, ...subjects } },
    }
}
const jevSettings = (subjects: Partial<SecretarySettings["criteria"]["subjects"]>) => settings({ sameAsAgent: false, provider: "jev", model: "jev-1" }, subjects)
const input = { text: "me empresta 50?", context: ["oi"], id: "T:subject", origin: "secretary-decision" }

beforeEach(() => vi.clearAllMocks())

describe("decideSubject com um modelo de decisão", () => {
    it("faixas: sim a partir de 70%, não até 30%", () => {
        expect([jevBandOf(0.7), jevBandOf(0.5), jevBandOf(0.3)]).toEqual(["yes", "unsure", "no"])
    })

    it("assunto bloqueado com sim ou incerto bloqueia; só o sim libera", async () => {
        mocks.decide.mockResolvedValueOnce({ model: "jev-1", answers: { b_dinheiro: { type: "noul", noul: 0.5 }, a_trabalho: { type: "noul", noul: 0.6 } } })
        const trace = await decideSubject(jevSettings({ blocked: [MONEY], mode: "only", allowed: [WORK] }), input)
        expect(trace.decider).toBe("decision")
        expect(trace.decision.blocked).toEqual(["dinheiro"])
        expect(trace.decision.allowed).toEqual([])
        expect(trace.answers.map((answer) => [answer.id, answer.band])).toEqual([["dinheiro", "unsure"], ["trabalho", "unsure"]])
        const call = mocks.decide.mock.calls[0]![0] as { provider: string; model: string; questions: Record<string, unknown>; tracking: { feature: string }; signal: AbortSignal }
        expect(Object.keys(call.questions)).toEqual(["b_dinheiro", "a_trabalho"])
        expect(call).toMatchObject({ provider: "jev", model: "jev-1", tracking: { feature: "secretary-decision" } })
        expect(call.signal).toBeInstanceOf(AbortSignal)

        mocks.decide.mockResolvedValueOnce({ answers: { b_dinheiro: { type: "noul", noul: 0.1 }, a_trabalho: { type: "noul", noul: 0.9 } } })
        const ok = await decideSubject(jevSettings({ blocked: [MONEY], mode: "only", allowed: [WORK] }), input)
        expect(ok.decision).toMatchObject({ blocked: [], allowed: ["trabalho"], topic: "Trabalho" })
    })

    it("resposta faltando ou modelo fora sobe o erro (o turno vira \"erro\")", async () => {
        mocks.decide.mockResolvedValueOnce({ answers: {} })
        await expect(decideSubject(jevSettings({ blocked: [MONEY] }), input)).rejects.toThrow("Dinheiro")
        mocks.decide.mockRejectedValueOnce(new Error("O JEV respondeu HTTP 500"))
        await expect(decideSubject(jevSettings({ blocked: [MONEY] }), input)).rejects.toThrow("HTTP 500")
    })

    it("Gemini de decisão usa as mesmas perguntas e faixas do JEV", async () => {
        const answers = { b_dinheiro: { type: "noul", noul: 0.5 }, a_trabalho: { type: "noul", noul: 0.9 } }
        const subjects = { blocked: [MONEY], mode: "only" as const, allowed: [WORK] }
        mocks.decide.mockResolvedValueOnce({ model: "jev-1", answers }).mockResolvedValueOnce({ model: "gemini-decision-2", answers })
        const jev = await decideSubject(jevSettings(subjects), input)
        const gemini = await decideSubject(settings({ sameAsAgent: false, provider: "gemini", model: "gemini-decision-2", modality: "decision" }, subjects), input)
        expect(gemini).toEqual({ ...jev, provider: "gemini", model: "gemini-decision-2" })
        const [first, second] = mocks.decide.mock.calls.map((call) => call[0] as { provider: string; state: unknown; questions: unknown })
        expect(second!.provider).toBe("gemini")
        expect([second!.state, second!.questions]).toEqual([first!.state, first!.questions])
        expect(mocks.inference).not.toHaveBeenCalled()
    })
})

describe("decideSubject com modelo de texto", () => {
    it("\"Mesmo do agente\" usa o modelo principal e descarta ids desconhecidos", async () => {
        mocks.inference.mockResolvedValueOnce({ blocked: ["dinheiro", "inventado"], allowed: ["trabalho"], topic: "Empréstimo", reason: "pede dinheiro" })
        const trace = await decideSubject(settings({}, { blocked: [MONEY] }), input)
        expect(mocks.inference).toHaveBeenCalledWith(expect.objectContaining({ model: expect.objectContaining({ provider: "opencode-go", model: "m" }), origin: "secretary-decision" }))
        expect(trace.decision).toEqual({ blocked: ["dinheiro"], allowed: [], topic: "Empréstimo", reason: "pede dinheiro" })
        expect(mocks.decide).not.toHaveBeenCalled()
    })
})

describe("modalidade de quem decide", () => {
    it("o mesmo id sem a marca de decisão é modelo de texto", async () => {
        mocks.inference.mockResolvedValueOnce({ blocked: [], allowed: [], topic: null, reason: null })
        const trace = await decideSubject(settings({ sameAsAgent: false, provider: "openai", model: "gpt-6-luna", modality: "text" }, { blocked: [MONEY] }), input)
        expect(trace.decider).toBe("model")
        expect(mocks.decide).not.toHaveBeenCalled()
    })

    it("modelo de decisão não exige preço manual; o de texto exige", () => {
        const roles = (modality: "text" | "decision", provider: "openai" | "jev" = "openai") => modelsInUse(settings({ sameAsAgent: false, provider, model: "gpt-6-luna", modality }, {})).map((item) => item.role)
        expect(roles("decision")).not.toContain("decision")
        expect(roles("text", "jev")).not.toContain("decision")
        expect(roles("text")).toContain("decision")
    })

    it("configuração salva só com o JEV vira decisão; decisão em provedor sem ela é recusada", () => {
        const saved = withSecretaryDefaults({ ...DEFAULT_SECRETARY_SETTINGS, decision: { model: { sameAsAgent: false, provider: "jev", model: "jev-1", agent: null, variant: null } } })
        expect(secretarySettingsSchema.parse(saved).decision.model).toMatchObject({ provider: "jev", model: "jev-1", modality: "decision" })
        const wrong = secretarySettingsSchema.safeParse(settings({ sameAsAgent: false, provider: "anthropic", model: "claude", modality: "decision" }, {}))
        expect(wrong.error?.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`)).toContain("decision.model.model: Este provedor não tem modelo desta modalidade")
    })
})

describe("orçamento diário", () => {
    it("soma as respostas e as decisões (texto, decisão e JEV, cada uma numa coleção só); a simulação fica de fora", async () => {
        mocks.consumption.mockResolvedValueOnce([{ total: 0.5 }])
        mocks.usage.mockResolvedValueOnce([{ total: 0.25 }])
        expect(await spentTodayUsd(new Date())).toBe(0.75)
        const match = (mocks.consumption.mock.calls[0]![0] as [{ $match: { origin: { $in: string[] } } }])[0].$match
        expect(match.origin.$in).toEqual(["secretary-agent", "secretary-decision"])
        expect(match.origin.$in).not.toContain("secretary-simulation")
        // Só o JEV entra por `ai_usage_logs`: os outros modelos de decisão já vêm em `ai_consumption_logs`.
        expect((mocks.usage.mock.calls[0]![0] as [{ $match: { feature: string } }])[0].$match).toMatchObject({ provider: "jev", feature: "secretary-decision" })
    })
})
