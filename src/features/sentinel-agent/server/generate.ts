import type { AiProviderId } from "@nandobfer/integracoes/modules/integrations/ia/ai/providers"
import { loggerFor } from "@/lib/logger"
import { SENTINEL_AGENT_LABEL, stepClosing, stepOpening, type SentinelTextSink } from "../output"
import { modelRefLabel, sentinelModelChain, type SentinelModelPart, type SentinelSettings } from "../schemas"
import type { ModelSwitch } from "../types"

export const log = loggerFor({ module: "sentinel-agent" })

/** Custo, trocas de modelo (D12) e onde a corrente de cada parte começa nesta avaliação (corrente "pegajosa"). */
export interface SentinelUsage {
    costUsd: number
    switches?: ModelSwitch[]
    chainStart?: Partial<Record<SentinelModelPart, number>>
}

/** Chamada de modelo do Sentinela: provedor, consumo (origem) e prazo. */
export interface SentinelCall {
    provider: AiProviderId
    model: string
    variant: string | null
    timeoutSeconds: number
    origin: string
    /** Feature do uso do JEV (`ai_usage_logs`). */
    jevFeature: string
    subject: string
    signal?: AbortSignal
    /** Saída ao vivo na mesa (OPE-235); sem ela (calibração), nada é publicado. */
    onText?: SentinelTextSink
}

/** Chamadas da corrente de uma parte (principal + fallbacks, D12) com o consumo e o prazo da avaliação. */
export function sentinelCalls(settings: SentinelSettings, part: SentinelModelPart, base: Pick<SentinelCall, "origin" | "jevFeature" | "subject" | "signal" | "onText">): SentinelCall[] {
    return sentinelModelChain(settings, part).map((ref) => ({ ...ref, timeoutSeconds: settings.timeoutSeconds, ...base }))
}

export const callSignal = (call: Pick<SentinelCall, "signal" | "timeoutSeconds">) =>
    call.signal ? AbortSignal.any([call.signal, AbortSignal.timeout(call.timeoutSeconds * 1000)]) : AbortSignal.timeout(call.timeoutSeconds * 1000)

/**
 * Gera texto pelo provedor configurado (`streamAi`, import sob demanda) e soma o custo; lança na falha. Com
 * `call.onText`, a chamada vira um bloco ao vivo na Saída da IA (`step` é o título); o bloco sempre fecha.
 */
export async function generateText(call: SentinelCall, request: { instructions: string; prompt: string; step?: string }, usage: SentinelUsage): Promise<string> {
    const { streamAi } = await import("@nandobfer/integracoes/modules/integrations/ia/ai/stream")
    const emit = call.onText
    let text = ""
    if (emit) emit(stepOpening(request.step ?? SENTINEL_AGENT_LABEL, modelRefLabel(call)))
    try {
        for await (const event of streamAi({
            provider: call.provider,
            model: call.model,
            variant: call.variant,
            instructions: request.instructions,
            prompt: request.prompt,
            title: "Agente Sentinela",
            signal: callSignal(call),
            consumption: { origin: call.origin, subject: call.subject },
        })) {
            if (event.type === "delta") {
                text += event.text
                if (emit && event.text) emit(event.text)
            }
            if (event.type === "error") throw new Error(event.message)
            if (event.type === "done") usage.costUsd += event.usage.costUsd ?? 0
        }
    } finally {
        if (emit) emit(stepClosing())
    }
    return text
}

/** Mapeia com concorrência limitada (as chamadas ao JEV não saem todas de uma vez). */
export async function mapLimited<T, R>(items: readonly T[], limit: number, run: (item: T, index: number) => Promise<R>, signal?: AbortSignal): Promise<R[]> {
    const results: R[] = new Array(items.length)
    let next = 0
    const worker = async () => {
        while (next < items.length) {
            if (signal?.aborted) throw signal.reason ?? new Error("Interrompido")
            const index = next++
            results[index] = await run(items[index]!, index)
        }
    }
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
    return results
}
