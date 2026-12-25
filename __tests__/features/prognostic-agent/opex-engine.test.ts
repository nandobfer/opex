import { beforeEach, describe, expect, it, vi } from "vitest"

/** Motor Opex do Prognóstico (OPE-277): só as leituras da análise, limites antes de cada passo e consumo registrado. */

interface Step {
    text?: string
    call?: { name: string; args: unknown }
    error?: unknown
    usage?: { inputTokens: number; outputTokens: number; totalTokens: number }
    cost?: { costUsd: number; billing: { allowanceUsd: number } | null }
}

const model = vi.hoisted(() => ({
    steps: [] as unknown[],
    requests: [] as { tools: string[]; messages: unknown[]; maxRetries?: number }[],
    results: [] as unknown[],
    consumption: [] as Record<string, unknown>[],
    current: null as unknown,
    /** Preço por token; `null` = desconhecido. */
    price: 0.000001 as number | null,
    /** Espaço na cota, na ordem em que é conferido; depois da lista vale `ok`. */
    rooms: [] as ("ok" | "balance-on" | "no-room" | "unknown" | Error)[],
    /** Segredo cadastrado agora na chave `k1`. */
    secret: "conta-a",
    asked: [] as { model: string; inputTokens: number; outputTokens: number; recentUsd: number; apiKeyId: string | null; credential: string | null }[],
    prepared: [] as { apiKeyId?: string | null; credential?: string | null }[],
    calls: [] as string[],
    dispose: vi.fn(async () => undefined),
    runTool: vi.fn(async (..._args: unknown[]) => ({ text: "F1 taxa", isError: false })),
}))

vi.mock("ai", () => ({
    dynamicTool: (definition: unknown) => definition,
    isStepCount: () => () => true,
    streamText: ({ tools, messages, maxRetries }: { tools: Record<string, { execute: (args: unknown) => Promise<unknown> }>; messages: unknown[]; maxRetries?: number }) => {
        const step = model.steps.shift() as Step
        model.current = step
        model.requests.push({ tools: Object.keys(tools), messages: [...messages], maxRetries })
        model.calls.push("envio")
        return {
            fullStream: (async function* () {
                if (step.text) yield { type: "text-delta", text: step.text }
                if (step.call) {
                    yield { type: "tool-call" }
                    model.results.push(await tools[step.call.name]!.execute(step.call.args))
                }
                if (step.error) return yield { type: "error", error: step.error }
                yield { type: "finish-step", usage: step.usage ?? { inputTokens: 100, outputTokens: 20, totalTokens: 120 } }
            })(),
            responseMessages: Promise.resolve([{ role: "assistant", content: step.text ?? "" }]),
        }
    },
}))
vi.mock("@nandobfer/integracoes/modules/integrations/ia/ai/stream", () => ({
    prepareModel: async (request: { apiKeyId?: string | null }) => {
        model.prepared.push(request)
        return { model: {}, providerOptions: {}, reasoning: null, apiKeyId: "k1", takeStepCost: () => (model.current as Step).cost ?? null, dispose: model.dispose }
    },
    // Como na lib: status conhecido tem texto próprio, o resto devolve a mensagem do provedor.
    describeAiError: (error: { statusCode?: number; message: string }) => (error.statusCode === 429 ? "A cota acabou." : error.message),
    samplingOptions: () => ({}),
}))
vi.mock("@nandobfer/integracoes/modules/integrations/ia/ai/consumption", () => ({ recordAiConsumption: async (entry: Record<string, unknown>) => void model.consumption.push(entry) }))
vi.mock("@nandobfer/integracoes/modules/integrations/ia/ai/pricing/server", () => ({
    createStepPricer: async () => ({ price: ({ input, output }: { input: number | null; output: number | null }) => ({ usd: model.price === null ? null : ((input ?? 0) + (output ?? 0)) * model.price, estimated: false }) }),
}))
vi.mock("@nandobfer/integracoes/modules/integrations/ia/features/opencode-quota/server/go-step-room", () => ({
    checkOpencodeGoStep: async (request: (typeof model.asked)[number]) => {
        model.calls.push("cota")
        model.asked.push(request)
        const state = model.rooms.shift() ?? "ok"
        if (state instanceof Error) throw state
        // Como na lib: o segredo de agora precisa ser o da conferência anterior.
        const credential = `impressao-${model.secret}`
        if (request.credential && request.credential !== credential) return { state: "changed", keyName: "Principal" }
        return state === "ok" ? { state, apiKeyId: "k1", credential } : { state, keyName: "Principal" }
    },
}))
vi.mock("@nandobfer/integracoes/modules/integrations/ia/models/AiConsumption", () => ({ AiConsumption: {} }))
vi.mock("@/features/prognostic-agent/server/tools", async () => {
    const { z } = await import("zod")
    return { runPrognosticTool: model.runTool, toolDefinitions: () => ["read_observability", "read_delivery"].map((name) => ({ name, title: name, description: name, schema: z.object({}) })) }
})

import { MAX_OUTPUT_TOKENS, MAX_REASONING_OUTPUT_TOKENS } from "@/features/prognostic-agent/constants"
import { openOpexEngine } from "@/features/prognostic-agent/server/engines/opex"
import type { EngineInput } from "@/features/prognostic-agent/server/engines/types"
import type { PrognosticSettings } from "@/features/prognostic-agent/schemas"
import { settings } from "../../helpers/prognostic"

const open = async (limits: Partial<PrognosticSettings["limits"]> = {}, provider = "gemini", variant: string | null = null) => {
    const controller = new AbortController()
    const spent = { steps: 0, tokens: 0 }
    const chosen = settings()
    const input = {
        runId: "r1",
        code: "OPE-9",
        config: { source: "agent", engine: "opex", provider, model: "gemini-pro", variant, settings: { ...chosen, limits: { ...chosen.limits, ...limits } } },
        instructions: (name: (tool: string) => string) => name("read_observability"),
        context: {},
        spent,
        onUsage: async ({ totalTokens }: { totalTokens: number }) => {
            spent.steps++
            spent.tokens += totalTokens
        },
        beginCall: async () => void model.calls.push("registro"),
        endCall: async () => void model.calls.push("consumo"),
        signal: controller.signal,
    } as unknown as EngineInput
    return { engine: await openOpexEngine(input), controller, spent }
}
const queue = (...steps: Step[]) => model.steps.push(...steps)
const reading: Step = { call: { name: "read_observability", args: { query: "compare" } } }

beforeEach(() => {
    vi.clearAllMocks()
    Object.assign(model, { steps: [], requests: [], results: [], consumption: [], current: null, price: 0.000001, rooms: [], secret: "conta-a", asked: [], prepared: [], calls: [] })
})

describe("conversa", () => {
    it("lê, responde, guarda a conversa para a correção e registra cada passo", async () => {
        queue(reading, { text: "relatório" }, { text: "corrigido" })
        const { engine, spent } = await open()
        expect(await engine.ask("analise")).toBe("relatório")
        expect(model.results).toEqual(["F1 taxa"])
        expect(model.requests[0]?.tools).toEqual(["read_observability", "read_delivery"])
        expect(await engine.ask("corrija")).toBe("corrigido")
        expect(model.requests[2]?.messages.length).toBeGreaterThan(model.requests[0]!.messages.length)
        expect(spent).toEqual({ steps: 3, tokens: 360 })
        expect(model.consumption.map(({ dedupKey, subject }) => [dedupKey, subject])).toEqual([1, 2, 3].map((index) => [`prognostic-agent:r1:${index}`, "r1"]))
        await engine.close()
        expect(model.dispose).toHaveBeenCalled()
    })

    it("cada chamada é registrada antes do envio e confirmada quando o consumo chega", async () => {
        queue({ text: "ok" }, { error: new Error("caiu") })
        const { engine } = await open()
        await engine.ask("a")
        await expect(engine.ask("b")).rejects.toMatchObject({ kind: "engine" })
        // A segunda pode ter sido cobrada: fica sem confirmação.
        expect(model.calls).toEqual(["registro", "envio", "consumo", "registro", "envio"])
    })

    it("erro do provedor vira mensagem curta, sem o texto dele", async () => {
        const failure = (message: string, statusCode?: number) => Object.assign(new Error(message), { statusCode, requestBodyValues: "segredo" })
        for (const [error, message] of [
            [failure("trecho: segredo", 500), "O provedor do modelo encerrou a análise com erro (HTTP 500). Tente de novo ou escolha outro modelo."],
            [failure("api key segredo", 401), "O provedor recusou a chave (HTTP 401). Confira em Integrações › Provedores de IA."],
            [failure("segredo", 429), "A cota acabou."],
        ] as const) {
            queue({ error })
            await expect((await open()).engine.ask("a")).rejects.toMatchObject({ kind: "engine", message })
        }
    })
})

describe("limites antes de cada passo", () => {
    it("tokens: o passo que estoura é o último", async () => {
        queue({ ...reading, usage: { inputTokens: 900, outputTokens: 200, totalTokens: 1_100 } }, { text: "não chega" })
        await expect((await open({ maxTokens: 1_000 })).engine.ask("a")).rejects.toMatchObject({ kind: "limit" })
        expect(model.requests).toHaveLength(1)
    })

    it("perto do fim dos passos a leitura é negada e o relatório é pedido", async () => {
        queue(reading, reading, { text: "relatório" })
        expect(await (await open({ maxSteps: 4 })).engine.ask("a")).toBe("relatório")
        expect(model.runTool).toHaveBeenCalledTimes(1)
        expect(model.results[1]).toContain("entregue o relatório")
    })

    it("teto em dólares: para antes do passo que não caberia e bloqueia quando o preço é desconhecido", async () => {
        queue({ text: "não chega" })
        await expect((await open({ maxCostUsd: 0.0001 })).engine.ask("a")).rejects.toMatchObject({ kind: "limit" })
        model.price = null
        await expect((await open({ maxCostUsd: 100 })).engine.ask("a")).rejects.toMatchObject({ kind: "limit" })
        expect(model.requests).toHaveLength(0)
    })

    it("teto em dólares: não repete a chamada sozinho e reserva também o raciocínio", async () => {
        const maxCostUsd = (MAX_OUTPUT_TOKENS + 10_000) * model.price!
        expect(MAX_REASONING_OUTPUT_TOKENS).toBeGreaterThan(MAX_OUTPUT_TOKENS + 10_000)
        queue({ text: "ok" }, { text: "não chega" })
        expect(await (await open({ maxCostUsd })).engine.ask("a")).toBe("ok")
        expect(model.requests[0]?.maxRetries).toBe(0)
        await expect((await open({ maxCostUsd }, "gemini", "high")).engine.ask("a")).rejects.toMatchObject({ kind: "limit" })
        // Texto maior que a reserva: cada byte conta como um token.
        await expect((await open({ maxCostUsd })).engine.ask("ção".repeat(4_000))).rejects.toMatchObject({ kind: "limit" })
        expect(model.requests).toHaveLength(1)
    })

    it("sem teto, preço desconhecido não impede e o custo do passo fica sem valor", async () => {
        model.price = null
        queue({ text: "ok" })
        expect(await (await open()).engine.ask("a")).toBe("ok")
        expect(model.consumption[0]).toMatchObject({ costUsd: null, listCost: { usd: null } })
    })

    it("OpenCode Go: sem garantia de que o passo cabe na cota, nada é enviado", async () => {
        for (const state of ["balance-on", "no-room", "unknown", new Error("fora do ar")] as const) {
            model.rooms = [state]
            await expect((await open({}, "opencode-go")).engine.ask("a")).rejects.toMatchObject({ kind: "limit" })
        }
        expect(model.calls).toEqual(["cota", "cota", "cota", "cota"])
        expect(model.prepared).toEqual([])
    })

    it("OpenCode Go: confere antes de cada passo, com o pior caso e o que já gastou, e só usa a chave conferida", async () => {
        const cost = { costUsd: 0.5, billing: { allowanceUsd: 0.5 } }
        queue({ ...reading, cost }, { text: "relatório", cost })
        await (await open({}, "opencode-go", "high")).engine.ask("a")
        expect(model.calls).toEqual(["cota", "registro", "envio", "consumo", "cota", "registro", "envio", "consumo"])
        expect(model.asked).toMatchObject([
            { model: "gemini-pro", outputTokens: MAX_REASONING_OUTPUT_TOKENS, recentUsd: 0, apiKeyId: null, credential: null },
            { outputTokens: MAX_REASONING_OUTPUT_TOKENS, recentUsd: 0.5, apiKeyId: "k1", credential: "impressao-conta-a" },
        ])
        expect(model.asked[1]!.inputTokens).toBeGreaterThan(model.asked[0]!.inputTokens)
        expect(model.prepared).toMatchObject([{ apiKeyId: "k1", credential: "impressao-conta-a" }])
    })

    it("OpenCode Go: segredo trocado no mesmo cadastro entre dois passos impede a segunda chamada", async () => {
        model.runTool.mockImplementationOnce(async () => {
            model.secret = "conta-b"
            return { text: "F1 taxa", isError: false }
        })
        queue(reading, { text: "não chega" })
        await expect((await open({}, "opencode-go")).engine.ask("a")).rejects.toMatchObject({ kind: "limit", message: expect.stringContaining("foi trocado durante a análise") })
        expect(model.calls).toEqual(["cota", "registro", "envio", "consumo", "cota"])
        expect(model.requests).toHaveLength(1)
        expect(model.prepared).toHaveLength(1)
    })

    it("Command Code: sem como garantir, nada é enviado", async () => {
        await expect((await open({}, "command-code")).engine.ask("a")).rejects.toMatchObject({ kind: "limit", message: expect.stringContaining("recarga automática") })
        expect(model.calls).toEqual([])
    })

    it("a cobrança ligada no meio da análise impede o passo seguinte, inclusive o do relatório", async () => {
        model.rooms = ["ok", "balance-on"]
        queue(reading, { text: "relatório" })
        await expect((await open({}, "opencode-go")).engine.ask("a")).rejects.toMatchObject({ kind: "limit", message: expect.stringContaining("Use balance") })
        expect(model.requests).toHaveLength(1)
    })

    it("cobrança à parte já feita recusa até o relatório final", async () => {
        const cost = { costUsd: 0.5, billing: { allowanceUsd: 0.2 } }
        for (const step of [{ ...reading, cost }, { text: "relatório", cost }]) {
            model.steps = [step, { text: "não chega" }]
            await expect((await open({}, "opencode-go")).engine.ask("a")).rejects.toMatchObject({ kind: "limit", message: expect.stringContaining("cota da assinatura") })
        }
        expect(model.requests).toHaveLength(2)
    })

    it("cancelada, não inicia passo nenhum", async () => {
        queue({ text: "não chega" })
        const { engine, controller } = await open()
        controller.abort(new Error("cancelada"))
        await expect(engine.ask("a")).rejects.toThrow("cancelada")
        expect(model.requests).toHaveLength(0)
    })
})
