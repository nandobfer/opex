import type { AiProviderId } from "@nandobfer/integracoes/modules/integrations/ia/ai/providers"
import { loggerFor } from "@/lib/logger"
import { SENTINEL_AGENT_LABEL, stepClosing, stepOpening, stepProgress, type SentinelTextSink } from "../output"
import { modelRefLabel, sentinelModelChain, type ModelModality, type SentinelModelPart, type SentinelRunSettings } from "../schemas"
import type { ModelSwitch } from "../types"

export const log = loggerFor({ module: "sentinel-agent" })

/** Custo, trocas de modelo (D12) e onde a corrente de cada parte começa nesta avaliação (corrente "pegajosa"). */
export interface SentinelUsage {
    costUsd: number
    switches?: ModelSwitch[]
    chainStart?: Partial<Record<SentinelModelPart, number>>
    /** Modelos (`provedor/modelo`) que responderam sem falha nesta avaliação, por parte (OPE-248, F6). */
    used?: Partial<Record<SentinelModelPart, string[]>>
}

/** O que gravar em `modelsUsed` ao fechar a avaliação (lista vazia = a parte não foi chamada). */
export const modelsUsedOf = (usage: SentinelUsage) => ({ writer: usage.used?.writer ?? [], scorer: usage.used?.scorer ?? [] })

/** Chamada de modelo do Sentinela: provedor, consumo (origem) e prazo. */
export interface SentinelCall {
    provider: AiProviderId
    model: string
    variant: string | null
    /** Texto (`streamAi`) ou decisão (`decide`, OPE-268). */
    modality: ModelModality
    timeoutSeconds: number
    origin: string
    /** Feature do consumo dos modelos de decisão (o JEV em `ai_usage_logs`; os demais como `origin` do provedor). */
    decisionFeature: string
    subject: string
    signal?: AbortSignal
    /** Saída ao vivo na mesa (OPE-235); sem ela (calibração), nada é publicado. */
    onText?: SentinelTextSink
    /**
     * Só o andamento (título do passo e modelo), sem o texto do modelo: a conferência de desvios (OPE-249) não repete na
     * Saída da IA as notas e explicações por trecho, que ficam só na aba Sentinela.
     */
    progressOnly?: boolean
}

/** Chamadas da corrente de uma parte (principal + fallbacks, D12) com o consumo e o prazo da avaliação. */
export function sentinelCalls(settings: Pick<SentinelRunSettings, SentinelModelPart | "timeoutSeconds">, part: SentinelModelPart, base: Pick<SentinelCall, "origin" | "decisionFeature" | "subject" | "signal" | "onText" | "progressOnly">): SentinelCall[] {
    return sentinelModelChain(settings, part).map((ref) => ({ ...ref, timeoutSeconds: settings.timeoutSeconds, ...base }))
}

export const callSignal = (call: Pick<SentinelCall, "signal" | "timeoutSeconds">) =>
    call.signal ? AbortSignal.any([call.signal, AbortSignal.timeout(call.timeoutSeconds * 1000)]) : AbortSignal.timeout(call.timeoutSeconds * 1000)

/** Prazo da configuração estourado (OPE-244): o mesmo texto do turno direto do Agente Arquiteto. */
export function sentinelTimeoutMessage(seconds: number): string {
    const span = seconds >= 60 ? `${Math.round(seconds / 60)} min` : `${seconds} s`
    return `o modelo não terminou em ${span} (tempo máximo da configuração)`
}

export const UNFINISHED_RESPONSE_MESSAGE = "o provedor encerrou a resposta sem concluir"

/**
 * Gera texto pelo provedor configurado (`streamAi`, import sob demanda) e soma o custo; lança na falha. Com
 * `call.onText`, a chamada vira um bloco ao vivo na Saída da IA (`step` é o título); o bloco sempre fecha.
 *
 * OPE-244 (dono em 02/12/2026, D1/D2): o `streamAi` encerra o abort em silêncio (sem `error` nem `done`), então o
 * tempo esgotado e o fim sem `done` são conferidos aqui e lançam — a corrente (D12) troca para o fallback. O
 * cancelamento da mesa relança o motivo do abort (não troca). `done` com texto vazio não é falha: vai ao parser.
 */
export async function generateText(call: SentinelCall, request: { instructions: string; prompt: string; step?: string }, usage: SentinelUsage): Promise<string> {
    const { streamAi } = await import("@nandobfer/integracoes/modules/integrations/ia/ai/stream")
    const progress = Boolean(call.onText && call.progressOnly)
    const emit = progress ? undefined : call.onText
    if (progress) call.onText!(stepProgress(request.step ?? SENTINEL_AGENT_LABEL, modelRefLabel(call)))
    const timeout = AbortSignal.timeout(call.timeoutSeconds * 1000)
    const signal = call.signal ? AbortSignal.any([call.signal, timeout]) : timeout
    let text = ""
    let done = false
    if (emit) emit(stepOpening(request.step ?? SENTINEL_AGENT_LABEL, modelRefLabel(call)))
    try {
        for await (const event of streamAi({
            provider: call.provider,
            model: call.model,
            variant: call.variant,
            instructions: request.instructions,
            prompt: request.prompt,
            title: "Agente Sentinela",
            signal,
            consumption: { origin: call.origin, subject: call.subject },
        })) {
            if (event.type === "delta") {
                text += event.text
                if (emit && event.text) emit(event.text)
            }
            if (event.type === "error") throw new Error(event.message)
            if (event.type === "done") {
                done = true
                usage.costUsd += event.usage.costUsd ?? 0
            }
        }
        if (call.signal?.aborted) throw call.signal.reason ?? new Error("Interrompido")
        if (timeout.aborted && !done) throw new Error(sentinelTimeoutMessage(call.timeoutSeconds))
        if (!done) throw new Error(UNFINISHED_RESPONSE_MESSAGE)
    } finally {
        if (emit) emit(stepClosing())
    }
    return text
}

/** Mapeia com concorrência limitada (as chamadas de decisão não saem todas de uma vez). */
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
