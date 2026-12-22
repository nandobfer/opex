import { beforeEach, describe, expect, it, vi } from "vitest"
vi.mock("@/features/engramind/server/instance", async () => (await import("../../helpers/engramind-instance")).instanceMock())

/**
 * OPE-269: o custo de um decisor que não é o JEV, do turno às somas. Só a resposta do provedor é simulada: o turno, a
 * decisão do assunto, o `decide()` da biblioteca, o registro do consumo e as agregações são os reais.
 */

const mocks = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, doDecide: vi.fn(), inference: vi.fn(), send: vi.fn(), sendOwner: vi.fn() }))

vi.mock("@nandobfer/integracoes/modules/integrations/ia/ai/gemini", async (importOriginal) => ({
    ...(await importOriginal<object>()),
    createGeminiProvider: async () => ({
        provider: { decisionModel: (modelId: string) => ({ specificationVersion: "v4", provider: "google", modelId, supportedQuestionTypes: ["boolean", "score", "choice"], doDecide: mocks.doDecide }) },
        currentKeyId: () => "key_gemini",
    }),
}))
vi.mock("@nandobfer/integracoes/modules/integrations/ia/models/AiConsumption", async () => ({ AiConsumption: await logCollection() }))
vi.mock("@nandobfer/integracoes/modules/integrations/ia/models/AiUsageLog", async () => ({ AiUsageLog: await logCollection() }))
vi.mock("@/lib/db", () => ({ dbConnect: async () => undefined, recordAudit: vi.fn(), AcaoAuditoria: {} }))
vi.mock("@/lib/pusher/channels", () => ({ publishAppEvent: vi.fn(async () => undefined) }))
vi.mock("@/features/evolution-api/server/contacts", () => ({ contactsByJid: async () => new Map() }))
vi.mock("@/features/evolution-api/server/client", () => ({ evolution: { findMessages: async () => ({ records: [] }), markAsRead: vi.fn(), sendPresence: vi.fn() } }))
vi.mock("@/features/evolution-api/server/lid", () => ({ conversationJids: async (_instance: string, jid: string) => [jid] }))
vi.mock("@/features/ai/server/self-memory/settings", () => ({ selfMemoryEnabled: async () => false }))
vi.mock("@/features/secretary-agent/server/settings", () => ({ loadSecretarySettings: async () => ({ settings: mocks.settings }) }))
vi.mock("@/features/secretary-agent/server/ai", () => ({ secretaryInference: mocks.inference }))
vi.mock("@/features/secretary-agent/server/media", () => ({ readTurnMedia: async (_settings: unknown, _instance: string, message: { text: string }) => ({ text: message.text, understood: false }) }))
vi.mock("@/features/secretary-agent/server/owner-questions", () => ({ askOwner: vi.fn(), publishNotices: vi.fn(), sendSecretaryText: mocks.send, sendOwnerText: mocks.sendOwner }))
vi.mock("@/features/secretary-agent/server/models", async () => {
    const { memoryModel } = await import("../../helpers/memory-model")
    return { secretaryDb: async () => undefined, SecretaryConversation: memoryModel(), SecretaryDecisionRecord: memoryModel(), SecretaryNotice: memoryModel() }
})

/** Coleção de consumo em memória com as agregações avaliadas de verdade. */
async function logCollection() {
    const { memoryModel } = await import("../../helpers/memory-model")
    const { runPipeline } = await import("../../helpers/mongo-pipeline")
    const model = memoryModel()
    return { ...model, aggregate: async (pipeline: Record<string, unknown>[]) => runPipeline(model.docs, pipeline) }
}

import type { MetricsContext } from "@/features/agent-metrics/server/context"
import type { ParsedMessage } from "@/features/evolution-api/message"
import { DEFAULT_SECRETARY_SETTINGS } from "@/features/secretary-agent/schemas"
import { spentTodayUsd } from "@/features/secretary-agent/server/budget"
import { secretaryMetrics } from "@/features/secretary-agent/server/metrics"
import { SecretaryConversation, SecretaryDecisionRecord } from "@/features/secretary-agent/server/models"
import { runSecretaryTurn } from "@/features/secretary-agent/server/turn"
import { AiConsumption } from "@nandobfer/integracoes/modules/integrations/ia/models/AiConsumption"
import { AiUsageLog } from "@nandobfer/integracoes/modules/integrations/ia/models/AiUsageLog"

const docsOf = (model: unknown) => (model as { docs: Record<string, unknown>[] }).docs
const CONTACT = "5531999999999@s.whatsapp.net"
const MONEY = { id: "dinheiro", name: "Dinheiro", description: "pedidos de pix", examples: [] }

async function turn(messageId: string, token: string) {
    const message: ParsedMessage = { id: messageId, chatJid: CONTACT, fromMe: false, isGroup: false, participant: null, pushName: "Ana", text: "me empresta 50?", media: null, quotedId: null, quotedAuthor: null, mentioned: [], timestamp: new Date(), ignorable: false }
    docsOf(SecretaryConversation).splice(0, Infinity, { _id: "c", instance: "opex", jid: CONTACT, token, pending: [message], lastOwnerMessageAt: null, pausedUntil: null })
    await runSecretaryTurn({ id: "c", instance: "opex", chatId: "5531999999999", ownerJid: "5531988887777@s.whatsapp.net", token, message })
    return docsOf(SecretaryDecisionRecord).find((doc) => String(doc._id).includes(messageId))
}

beforeEach(() => {
    vi.clearAllMocks()
    for (const model of [AiConsumption, AiUsageLog, SecretaryDecisionRecord]) docsOf(model).length = 0
    const { criteria, limits, main } = DEFAULT_SECRETARY_SETTINGS
    mocks.settings = {
        ...DEFAULT_SECRETARY_SETTINGS,
        enabled: true,
        instance: "opex",
        main: { ...main, provider: "opencode-go", model: "m" },
        decision: { model: { ...DEFAULT_SECRETARY_SETTINGS.decision.model, sameAsAgent: false, provider: "gemini", model: "gemini-decision-2", modality: "decision" } },
        criteria: { ...criteria, subjects: { ...criteria.subjects, blocked: [MONEY] } },
        limits: { ...limits, dailyBudgetUsd: 0.04 },
    }
    // 500 mil tokens a US$ 0,10 por milhão = US$ 0,05.
    mocks.doDecide.mockResolvedValue({ answers: { b_dinheiro: { type: "boolean", probability: 0.9 } }, usage: { inputTokens: 500_000, outputTokens: 0 }, warnings: [], response: { modelId: "gemini-decision-2" } })
})

describe("custo de um decisor que não é o JEV", () => {
    it("o consumo gravado no turno aparece no custo da execução, no gasto do dia e no KPI, uma vez só", async () => {
        const record = await turn("M1", "T1")
        expect(record).toMatchObject({ decision: "subject-blocked" })
        expect(docsOf(AiConsumption)).toEqual([expect.objectContaining({ provider: "gemini", model: "gemini-decision-2", origin: "secretary-decision", subject: "T1", inputTokens: 500_000 })])
        expect(docsOf(AiUsageLog)).toEqual([])

        expect(record!.costUsd).toBeCloseTo(0.05, 10)
        expect(await spentTodayUsd(new Date())).toBeCloseTo(0.05, 10)
        const range = { from: new Date(Date.now() - 60_000), to: new Date(Date.now() + 60_000) }
        const cost = (await secretaryMetrics({ range } as MetricsContext)).kpis.find((item) => item.id === "secretary-cost")
        expect(cost!.value).toBeCloseTo(0.05, 10)
    })

    it("cada execução soma só o próprio token e o gasto do decisor esgota o orçamento diário", async () => {
        await turn("M1", "T1")
        const second = await turn("M2", "T2")
        expect(second).toMatchObject({ decision: "limit-reached", costUsd: 0 })
        expect(mocks.doDecide).toHaveBeenCalledTimes(1)
        expect(mocks.inference).not.toHaveBeenCalled()
    })
})
