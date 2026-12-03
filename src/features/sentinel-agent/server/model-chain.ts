import { runModelChain } from "@nandobfer/integracoes/ia/agents"
import { modelRefLabel, type SentinelModelPart } from "../schemas"
import type { ModelSwitch } from "../types"
import type { SentinelCall, SentinelUsage } from "./generate"

/**
 * Corrente de modelos do Agente Sentinela (D12, dono em 01/12/2026): o principal seguido dos fallbacks, pela mesma
 * `runModelChain` da lib. Troca só em falha do provedor (erro do `streamAi`/JEV, indisponível, 429, tempo
 * esgotado); o cancelamento da mesa e a resposta fora do formato não trocam (o formato é conferido depois, fora da
 * corrente). A corrente é "pegajosa" na avaliação: depois de uma troca, as próximas chamadas começam pelo modelo
 * que funcionou (o estado fica no `usage`).
 */

type Attempt<R> = { ok: true; value: R } | { ok: false; error: unknown }

export const CHAIN_EXHAUSTED_MESSAGE = "Todos os modelos de fallback também falharam"

const reasonOf = (error: unknown) => {
    const text = error instanceof Error ? error.message : String(error)
    const line = text.split("\n")[0]!.trim()
    return line.length > 160 ? `${line.slice(0, 157)}…` : line || "erro do provedor"
}

/** Onde a corrente de cada parte começa (a última que funcionou nesta avaliação). */
const startOf = (usage: SentinelUsage, part: SentinelModelPart) => usage.chainStart?.[part] ?? 0

/**
 * Roda `attempt` na corrente da parte. Devolve o valor da primeira chamada que não falhou no provedor; sem nenhuma,
 * lança "Todos os modelos de fallback também falharam (motivo)" — ou o erro original quando não há fallback.
 */
export async function runSentinelChain<R>(part: SentinelModelPart, chain: readonly SentinelCall[], usage: SentinelUsage, attempt: (call: SentinelCall) => Promise<R>, signal?: AbortSignal): Promise<{ value: R; call: SentinelCall }> {
    if (!chain.length) throw new Error(`O ${part === "writer" ? "redator" : "modelo que dá a nota"} do Agente Sentinela não está configurado`)
    const start = Math.min(startOf(usage, part), chain.length - 1)
    const slice = chain.slice(start)
    const run = await runModelChain<SentinelCall, Attempt<R>>(
        slice,
        async (call) => {
            try {
                return { ok: true, value: await attempt(call) }
            } catch (error) {
                // Cancelamento da mesa: para na hora (não é falha do modelo).
                if (signal?.aborted) throw error
                return { ok: false, error }
            }
        },
        {
            signal,
            shouldFallback: (result) => !result.ok,
            reason: (result) => (result.ok ? null : reasonOf(result.error)),
            onSwitch(change) {
                const entry: ModelSwitch = { part, from: modelRefLabel(change.from), to: modelRefLabel(change.to), reason: change.reason, index: start + change.index, total: chain.length - 1, at: new Date().toISOString() }
                const switches = (usage.switches ??= [])
                // Com concorrência, a mesma troca não é registrada duas vezes.
                if (!switches.some((known) => known.part === entry.part && known.from === entry.from && known.to === entry.to)) switches.push(entry)
            },
        },
    )
    if (run.result.ok) {
        usage.chainStart = { ...(usage.chainStart ?? {}), [part]: start + run.index }
        // Modelos que de fato responderam nesta avaliação (F6), na ordem em que entraram.
        const label = modelRefLabel(run.choice)
        const used = (usage.used ??= {})
        const list = (used[part] ??= [])
        if (!list.includes(label)) list.push(label)
        return { value: run.result.value, call: run.choice }
    }
    if (chain.length > 1) throw new Error(`${CHAIN_EXHAUSTED_MESSAGE} (${reasonOf(run.result.error)})`)
    throw run.result.error
}

/**
 * Soma o custo, as trocas e os modelos usados de uma avaliação noutra (a calibração, F3), sem levar o ponto de
 * partida da corrente: cada avaliação recomeça pelo modelo principal.
 */
export function mergeUsage(into: SentinelUsage, from: SentinelUsage): void {
    into.costUsd += from.costUsd
    for (const change of from.switches ?? []) {
        const switches = (into.switches ??= [])
        if (!switches.some((known) => known.part === change.part && known.from === change.from && known.to === change.to)) switches.push(change)
    }
    for (const [part, labels] of Object.entries(from.used ?? {}) as [SentinelModelPart, string[]][]) {
        const list = ((into.used ??= {})[part] ??= [])
        for (const label of labels) if (!list.includes(label)) list.push(label)
    }
}

/** Aviso da troca na Saída da IA (o mesmo texto dos outros agentes). */
export function modelSwitchNotice(change: ModelSwitch): string {
    const who = change.part === "writer" ? "Agente Sentinela (redator)" : "Agente Sentinela (nota)"
    return `${who}: ${change.from} falhou (${change.reason}): continuando com ${change.to} — fallback ${change.index} de ${change.total}.`
}
