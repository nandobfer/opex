import { randomBytes } from "crypto"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * Motor Opex com a biblioteca fixada de verdade (OPE-277): conferência da cota, preparação do modelo e SDK são reais. Só o HTTP
 * do OpenCode Go, o chaveiro gravado e o registro do consumo são simulados.
 */

const mocks = vi.hoisted(() => ({ stored: null as unknown }))

vi.mock("@nandobfer/integracoes/modules/server/store", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), loadStoredIntegration: async () => mocks.stored }))
vi.mock("@nandobfer/integracoes/modules/server/debug", async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    integrationDebug: () => ({}),
    debugFetch: (_debug: unknown, _label: string, url: string, init: RequestInit) => fetch(url, init),
}))
vi.mock("@nandobfer/integracoes/modules/integrations/ia/ai/consumption", () => ({ recordAiConsumption: async () => undefined }))
vi.mock("@nandobfer/integracoes/modules/integrations/ia/ai/pricing/server", () => ({ createStepPricer: async () => ({ price: () => ({ usd: 0, estimated: false }) }) }))
vi.mock("@nandobfer/integracoes/modules/integrations/ia/models/AiConsumption", () => ({ AiConsumption: {} }))
vi.mock("@/features/prognostic-agent/server/tools", async () => {
    const { z } = await import("zod")
    return { runPrognosticTool: async () => ({ text: "F1 taxa", isError: false }), toolDefinitions: () => [{ name: "read_delivery", title: "Entrega", description: "Entrega", schema: z.object({}) }] }
})

import { encryptSecret } from "@/lib/crypto/secretBox"
import { resetAiKeyRotation } from "@nandobfer/integracoes/modules/integrations/ia/ai/api-keys"
import { clearOpencodeGoCatalogCache } from "@nandobfer/integracoes/modules/integrations/ia/ai/opencode-go"
import { openOpexEngine } from "@/features/prognostic-agent/server/engines/opex"
import type { EngineInput } from "@/features/prognostic-agent/server/engines/types"
import { settings } from "../../helpers/prognostic"

const MODEL = "glm"
const [BLOCKED, ACCOUNT_A, ACCOUNT_B] = ["oc_sk_com_saldo", "oc_sk_conta_a", "oc_sk_conta_b"] as const

/** `k1` tem "Use balance" ligado; `k2` é a única que pode ser usada. */
const saveKeys = (secret: string) => {
    const key = (id: string, value: string, order: number) => ({ id, name: `Chave ${id}`, secret: encryptSecret(value), createdAt: new Date(order), updatedAt: new Date(order) })
    mocks.stored = { integrationId: "ai_opencode_go", apiKeys: [key("k1", BLOCKED, 1), key("k2", secret, 2)], activeApiKeyId: "k1", selectedApiKeyIds: ["k1", "k2"] }
}

const catalog = { data: [{ id: MODEL, type: "chat", cost: { text: { input: { price: 0.1 }, output: { price: 0.1 } } }, go: { monthly_usage: { go: 60 } }, api: { "chat-completions": {} } }] }
const accountOf = (secret: string) => {
    const meter = { limitMicroCents: "6000000000", usedMicroCents: "0" }
    return { product: "go", useBalance: secret === BLOCKED, access: { startsAt: "2026-01-01T00:00:00Z", endsAt: "2999-01-01T00:00:00Z", meters: { fiveHour: meter, week: meter, month: meter } } }
}
const answer = (delta: Record<string, unknown>, finish: string) => {
    const base = { id: "c1", object: "chat.completion.chunk", created: 1, model: MODEL }
    const chunks = [
        { ...base, choices: [{ index: 0, delta: { role: "assistant", ...delta }, finish_reason: null }] },
        { ...base, choices: [{ index: 0, delta: {}, finish_reason: finish }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15, cost: 0, opencode: { billing_source: "go", allowance: 0.001 } } },
    ]
    return new Response(`${chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("")}data: [DONE]\n\n`, { headers: { "Content-Type": "text/event-stream" } })
}

/** Segredo que chegou em cada chamada ao provedor, na ordem. */
let sent: ["conta" | "inferência", string][]
/** Roda enquanto o provedor responde. */
let during: { account?: (secret: string) => void; inference?: () => void }

const provider = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input)
    const secret = new Headers(init?.headers).get("authorization")!.replace("Bearer ", "")
    if (url.endsWith("/models")) return Response.json(catalog)
    if (url.endsWith("/go/status")) {
        sent.push(["conta", secret])
        during.account?.(secret)
        return Response.json(accountOf(secret))
    }
    if (!url.endsWith("/chat/completions")) throw new Error(`chamada inesperada: ${url}`)
    sent.push(["inferência", secret])
    during.inference?.()
    return sent.filter(([kind]) => kind === "inferência").length === 1
        ? answer({ tool_calls: [{ index: 0, id: "t1", type: "function", function: { name: "read_delivery", arguments: "{}" } }] }, "tool_calls")
        : answer({ content: "relatório" }, "stop")
}

const ask = async () => {
    const spent = { steps: 0, tokens: 0 }
    const engine = await openOpexEngine({
        runId: "r1",
        code: "OPE-9",
        config: { source: "agent", engine: "opex", provider: "opencode-go", model: MODEL, variant: null, settings: settings() },
        instructions: () => "Analise.",
        context: {},
        spent,
        onUsage: async () => void spent.steps++,
        beginCall: async () => undefined,
        endCall: async () => undefined,
        signal: new AbortController().signal,
    } as unknown as EngineInput)
    return engine.ask("analise")
}

const savedKey = process.env.INTEGRATIONS_ENCRYPTION_KEY
beforeEach(() => {
    process.env.INTEGRATIONS_ENCRYPTION_KEY = randomBytes(32).toString("base64")
    sent = []
    during = {}
    resetAiKeyRotation()
    clearOpencodeGoCatalogCache()
    saveKeys(ACCOUNT_A)
    vi.stubGlobal("fetch", vi.fn(provider))
})
afterEach(() => {
    if (savedKey === undefined) delete process.env.INTEGRATIONS_ENCRYPTION_KEY
    else process.env.INTEGRATIONS_ENCRYPTION_KEY = savedKey
    vi.unstubAllGlobals()
})

// Prazo maior: o primeiro caso carrega a biblioteca e a SDK de IA reais, sob demanda.
describe("OpenCode Go: a conta conferida é a que recebe a chamada", { timeout: 30_000 }, () => {
    it("sem troca, todo passo é enviado com o segredo da última conta consultada", async () => {
        expect(await ask()).toBe("relatório")
        expect(sent).toEqual([
            ["conta", BLOCKED],
            ["conta", ACCOUNT_A],
            ["inferência", ACCOUNT_A],
            ["conta", ACCOUNT_A],
            ["inferência", ACCOUNT_A],
        ])
    })

    it("segredo trocado entre a conferência e a preparação do modelo: nenhuma inferência é enviada", async () => {
        during.account = (secret) => {
            if (secret === ACCOUNT_A) saveKeys(ACCOUNT_B)
        }
        await expect(ask()).rejects.toMatchObject({ kind: "engine", message: expect.stringContaining("trocada depois da conferência") })
        expect(sent).toEqual([
            ["conta", BLOCKED],
            ["conta", ACCOUNT_A],
        ])
    })

    it("segredo trocado entre dois passos: a segunda inferência não é enviada", async () => {
        during.inference = () => saveKeys(ACCOUNT_B)
        await expect(ask()).rejects.toMatchObject({ kind: "limit", message: expect.stringContaining("foi trocado durante a análise") })
        expect(sent).toEqual([
            ["conta", BLOCKED],
            ["conta", ACCOUNT_A],
            ["inferência", ACCOUNT_A],
        ])
    })
})
