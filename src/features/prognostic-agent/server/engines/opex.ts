import { dynamicTool, isStepCount, streamText, type ModelMessage, type ToolSet } from "ai"
import { z } from "zod"
import { recordAiConsumption } from "@nandobfer/integracoes/modules/integrations/ia/ai/consumption"
import { missingCost } from "@nandobfer/integracoes/modules/integrations/ia/ai/pricing/compute"
import { tokenDetailsOf, tokensFromUsage } from "@nandobfer/integracoes/modules/integrations/ia/ai/pricing/usage"
import { cachedInstructions, markLastMessageForCache, usesExplicitPromptCache } from "@nandobfer/integracoes/modules/integrations/ia/ai/prompt-cache"
import { isAiProviderId } from "@nandobfer/integracoes/modules/integrations/ia/ai/providers"
import { describeAiError, prepareModel, samplingOptions } from "@nandobfer/integracoes/modules/integrations/ia/ai/stream"
import { MAX_OUTPUT_TOKENS, PROGNOSTIC_AGENT_NAME, PROGNOSTIC_ORIGIN } from "../../constants"
import { costBlock, estimateTokens, limitReached } from "../../logic/budget"
import { loadPricer, worstStepUsd } from "../costs"
import { runPrognosticTool, toolDefinitions } from "../tools"
import { StopError, type EngineInput, type EngineSession } from "./types"

/**
 * Motor Opex: um passo do modelo por vez. Antes de cada um o Opex confere passos, tokens e, com teto financeiro, se o pior caso
 * do passo cabe no que resta. O agente só recebe as leituras da análise.
 */

const REPORT_NOW = "Os passos estão acabando. Não leia mais nada: entregue o relatório com o que já tem."

export async function openOpexEngine(input: EngineInput): Promise<EngineSession> {
    const { config, context, signal, spent, runId } = input
    const { provider, model, variant, settings } = config
    if (!provider || !isAiProviderId(provider)) throw new StopError("engine", "Escolha o provedor e o modelo do agente.")
    const { maxCostUsd, maxSteps } = settings.limits
    const pricer = await loadPricer(provider, model, signal)
    const prepared = await prepareModel({ provider, model, variant, title: PROGNOSTIC_AGENT_NAME, session: `opex-prognostic-${runId}`, signal })
    const instructions = input.instructions((tool) => tool)
    const definitions = toolDefinitions(context)
    const tools: ToolSet = Object.fromEntries(
        definitions.map(({ name, description, schema }) => [
            name,
            dynamicTool({
                description,
                inputSchema: schema,
                execute: async (args) => {
                    // Sobra ao menos um passo para o relatório e outro para a correção.
                    if (spent.steps >= maxSteps - 3) return REPORT_NOW
                    const { text, isError } = await runPrognosticTool(name, args, context)
                    return isError ? `Erro: ${text}` : text
                },
            }),
        ]),
    )
    const fixedCharacters = instructions.length + JSON.stringify(definitions.map(({ name, description, schema }) => ({ name, description, schema: z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }) }))).length
    const messages: ModelMessage[] = []
    /** Preço de tabela já usado; `null` = algum passo sem preço. */
    let spentUsd: number | null = 0
    let blocked: string | null = null

    const assertRoom = () => {
        signal.throwIfAborted()
        const worst = maxCostUsd === null ? null : worstStepUsd(pricer, estimateTokens(fixedCharacters + JSON.stringify(messages).length), variant)
        const reason = blocked ?? limitReached(spent, settings.limits) ?? costBlock(maxCostUsd, spentUsd, worst)
        if (reason) throw new StopError("limit", reason)
    }

    const runStep = async (): Promise<{ text: string; more: boolean }> => {
        assertRoom()
        const startedAt = new Date()
        const result = streamText({
            model: prepared.model,
            instructions: cachedInstructions(provider, instructions) as Parameters<typeof streamText>[0]["instructions"],
            messages: usesExplicitPromptCache(provider) ? markLastMessageForCache(provider, messages) : messages,
            tools,
            stopWhen: isStepCount(1),
            abortSignal: signal,
            providerOptions: prepared.providerOptions,
            ...(prepared.reasoning ? { reasoning: prepared.reasoning } : {}),
            ...samplingOptions({ provider, variant, maxOutputTokens: MAX_OUTPUT_TOKENS }),
        })
        let text = ""
        let called = false
        let failure: string | null = null
        for await (const part of result.fullStream) {
            if (part.type === "text-delta") text += part.text ?? ""
            else if (part.type === "tool-call") called = true
            else if (part.type === "error") failure = describeAiError(part.error, provider, model)
            else if (part.type === "finish-step") {
                const tokens = tokensFromUsage(part.usage)
                const cost = prepared.takeStepCost(part.providerMetadata)
                const listCost = pricer?.price(tokens, startedAt, cost?.billing ?? null) ?? missingCost("Tabela de preços indisponível")
                const inputTokens = tokens.input ?? 0
                const outputTokens = tokens.output ?? 0
                const totalTokens = part.usage?.totalTokens ?? inputTokens + outputTokens
                spentUsd = spentUsd === null || listCost.usd === null ? null : spentUsd + Math.max(listCost.usd, cost?.costUsd ?? 0)
                await recordAiConsumption({
                    dedupKey: `${PROGNOSTIC_ORIGIN}:${runId}:${spent.steps + 1}`,
                    provider,
                    origin: PROGNOSTIC_ORIGIN,
                    subject: runId,
                    model,
                    inputTokens: tokens.input,
                    outputTokens: tokens.output,
                    totalTokens,
                    costUsd: cost?.costUsd ?? null,
                    apiKeyId: prepared.apiKeyId,
                    billing: cost?.billing ?? null,
                    tokenDetails: tokenDetailsOf(tokens),
                    listCost,
                })
                await input.onUsage({ inputTokens, outputTokens, cachedTokens: tokens.cacheRead ?? 0, reasoningTokens: tokens.reasoning ?? 0, totalTokens, reportedUsd: 0 })
                // Na assinatura, cobrança além da cota nunca segue em silêncio.
                if (provider === "opencode-go" && cost?.billing && (cost.costUsd ?? 0) - (cost.billing.allowanceUsd ?? 0) > 0) blocked = "A cota da assinatura acabou e o provedor começou a cobrar à parte: a análise parou."
            }
        }
        signal.throwIfAborted()
        if (failure) throw new StopError("engine", failure)
        messages.push(...((await result.responseMessages) as ModelMessage[]))
        return { text: text.trim(), more: called }
    }

    return {
        ask: async (text) => {
            messages.push({ role: "user", content: text })
            try {
                for (;;) {
                    const step = await runStep()
                    if (!step.more) return step.text
                }
            } catch (error) {
                signal.throwIfAborted()
                throw error instanceof StopError ? error : new StopError("engine", describeAiError(error, provider, model))
            }
        },
        close: async () => {
            await prepared.dispose().catch(() => undefined)
        },
    }
}
