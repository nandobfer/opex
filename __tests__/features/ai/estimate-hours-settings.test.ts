import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
    doc: null as null | { settings: Record<string, unknown>; updatedAt: Date },
    updateOne: vi.fn(),
    recordAudit: vi.fn(),
    publish: vi.fn(async () => {}),
    statuses: vi.fn(),
    confirm: vi.fn(),
    models: vi.fn(),
    agents: vi.fn(),
}))

vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(), recordAudit: mocks.recordAudit, AcaoAuditoria: { CRIAR: "CRIAR", ATUALIZAR: "ATUALIZAR" } }))
// OPE-230: a configuração das features é gravada pelo core de agentes da biblioteca (mesmo modelo e coleção).
vi.mock("@nandobfer/integracoes/modules/integrations/ia/models/AiFeatureSetting", () => ({
    AiFeatureSetting: {
        findOne: () => ({ lean: async () => mocks.doc }),
        updateOne: mocks.updateOne,
    },
}))
vi.mock("@nandobfer/integracoes/modules/integrations/ia/ai/catalog", () => ({ getAiProviderStatuses: mocks.statuses, listAiModels: mocks.models, listAiAgents: mocks.agents }))
// A conexão é confirmada na hora (OPE-91); aqui ela segue o status gravado do mock.
vi.mock("@nandobfer/integracoes/modules/integrations/ia/ai/connection", () => ({ confirmAiProviderConnection: mocks.confirm }))
vi.mock("@nandobfer/integracoes/modules/server/services", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), dbConnect: vi.fn(), recordAudit: mocks.recordAudit, publishAppEvent: mocks.publish }))
vi.mock("@/lib/pusher/channels", () => ({ publishAppEvent: mocks.publish }))
vi.mock("@/lib/after-response", () => ({ runAfterResponse: vi.fn() }))

import { DEFAULT_ESTIMATE_HOURS_SETTINGS, estimateHoursSettingsSchema, type EstimateHoursSettings } from "@/features/ai/schemas"
import { availabilityOfEstimateHours, getEstimateHoursSettings, normalizeEstimateHoursSettings, saveEstimateHoursSettings } from "@/features/ai/server/settings"

const settings = (overrides: Partial<EstimateHoursSettings> = {}): EstimateHoursSettings => ({
    ...DEFAULT_ESTIMATE_HOURS_SETTINGS,
    enabled: true,
    provider: "opencode",
    model: "anthropic/claude",
    ...overrides,
})

const connected = (overrides: Record<string, unknown> = {}) => [
    { id: "opencode", integrationId: "ai_opencode", name: "OpenCode", configured: true, connected: true, ...overrides },
    { id: "gemini", integrationId: "ai_gemini", name: "Gemini", configured: false, connected: false },
]

beforeEach(() => {
    vi.clearAllMocks()
    mocks.doc = null
    mocks.statuses.mockResolvedValue(connected())
    mocks.confirm.mockImplementation(async (id: string) => {
        const status = ((await mocks.statuses()) as { id: string; configured: boolean; connected: boolean }[]).find((item) => item.id === id)
        return { configured: Boolean(status?.configured), connected: Boolean(status?.connected), detail: null }
    })
    mocks.models.mockResolvedValue([{ id: "anthropic/claude", name: "Claude", variants: ["high"], group: "anthropic", contextWindow: null, free: false }])
    mocks.agents.mockResolvedValue([{ id: "estimador", name: "Estimador", description: null }])
})

describe('schema de "Estimar prazos"', () => {
    it("ativada exige provedor e modelo; desativada aceita vazio", () => {
        const result = estimateHoursSettingsSchema.safeParse({ ...DEFAULT_ESTIMATE_HOURS_SETTINGS, enabled: true })
        expect(result.success).toBe(false)
        expect(result.error?.issues.map((issue) => issue.message)).toEqual(["Selecione o provedor", "Selecione o modelo"])
        expect(estimateHoursSettingsSchema.safeParse(DEFAULT_ESTIMATE_HOURS_SETTINGS).success).toBe(true)
    })
})

describe("configuração e disponibilidade", () => {
    it("sem nada salvo, devolve os valores iniciais (desativada) e explica o motivo", async () => {
        const dto = await getEstimateHoursSettings()
        expect(dto).toMatchObject({ isDefault: true, settings: DEFAULT_ESTIMATE_HOURS_SETTINGS, availability: { available: false } })
        expect(dto.availability.reason).toContain("desativada")
    })

    it("disponível só com a feature ativa, provedor e modelo escolhidos e o provedor conectado", async () => {
        expect(await availabilityOfEstimateHours(settings())).toEqual({ available: true, reason: null })
        expect((await availabilityOfEstimateHours(settings({ model: null }))).reason).toContain("provedor e o modelo")
        mocks.statuses.mockResolvedValue(connected({ connected: false }))
        expect((await availabilityOfEstimateHours(settings())).reason).toContain("OpenCode não está conectado")
    })

    it("normaliza agente e variante vazios para null", () => {
        expect(normalizeEstimateHoursSettings(settings({ agent: "", variant: "" }))).toMatchObject({ agent: null, variant: null })
    })
})

describe("salvar", () => {
    it("confere o catálogo do OpenCode, grava, audita e avisa as telas", async () => {
        await saveEstimateHoursSettings(settings({ agent: "estimador", variant: "high" }), "local")
        expect(mocks.updateOne).toHaveBeenCalledWith({ feature: "estimate-hours" }, expect.objectContaining({ $set: expect.objectContaining({ settings: expect.objectContaining({ agent: "estimador", variant: "high" }), updatedBy: "local" }) }), { upsert: true })
        expect(mocks.recordAudit).toHaveBeenCalledWith(expect.objectContaining({ entidade: "FeatureIA", entidadeId: "estimate-hours", acao: "CRIAR" }))
        expect(mocks.publish).toHaveBeenCalledWith("ai-feature-updated", { feature: "estimate-hours" })
    })

    it("modelo/variante/agente inexistentes são recusados sem gravar", async () => {
        await expect(saveEstimateHoursSettings(settings({ model: "x/y" }), "local")).rejects.toMatchObject({ code: "AI_MODEL_NOT_FOUND" })
        await expect(saveEstimateHoursSettings(settings({ variant: "max" }), "local")).rejects.toMatchObject({ code: "AI_VARIANT_NOT_FOUND" })
        await expect(saveEstimateHoursSettings(settings({ agent: "build" }), "local")).rejects.toMatchObject({ code: "AI_AGENT_NOT_FOUND" })
        expect(mocks.updateOne).not.toHaveBeenCalled()
    })

    it("modelo de decisão é conferido no catálogo de decisão e grava a modalidade, sem os campos de texto", async () => {
        mocks.statuses.mockResolvedValue([{ id: "gemini", integrationId: "ai_gemini", name: "Gemini", configured: true, connected: true }])
        mocks.models.mockImplementation(async (_provider: string, options?: { kind?: string }) => [{ id: options?.kind === "decision" ? "gemini-decision-2" : "gemini-3-flash", name: "x", variants: [], group: null, contextWindow: null, free: false }])
        const decision = { provider: "gemini" as const, model: "gemini-decision-2", modality: "decision" as const, temperature: 1, maxOutputTokens: 512, variant: "high" }
        await saveEstimateHoursSettings(settings(decision), "local")
        expect(mocks.updateOne).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ $set: expect.objectContaining({ settings: expect.objectContaining({ model: "gemini-decision-2", modality: "decision", temperature: null, maxOutputTokens: null, variant: null }) }) }), { upsert: true })
        mocks.updateOne.mockClear()
        // O id da outra modalidade não serve, nos dois sentidos.
        await expect(saveEstimateHoursSettings(settings({ ...decision, model: "gemini-3-flash" }), "local")).rejects.toMatchObject({ code: "AI_MODEL_NOT_FOUND" })
        await expect(saveEstimateHoursSettings(settings({ provider: "gemini", model: "gemini-decision-2" }), "local")).rejects.toMatchObject({ code: "AI_MODEL_NOT_FOUND" })
        expect(mocks.updateOne).not.toHaveBeenCalled()
    })

    it("configuração salva só com o JEV é lida como decisão", async () => {
        mocks.doc = { settings: { ...settings({ provider: "jev", model: "jev-latest" }) }, updatedAt: new Date() }
        expect((await getEstimateHoursSettings()).settings).toMatchObject({ provider: "jev", model: "jev-latest", modality: "decision" })
    })
})
