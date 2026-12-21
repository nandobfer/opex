/**
 * Saída ao vivo do Agente Sentinela na Saída da IA da mesa (OPE-235). Módulo puro: os títulos do turno e de cada
 * chamada de modelo, a abertura/fechamento do bloco de código (4 crases: segue válido quando o modelo responde
 * dentro de ```json) e as linhas de situação do diff e da nota pelo JEV.
 */

import { modelRefLabel, sentinelModelChain, type SentinelModelPart, type SentinelRunSettings } from "./schemas"

/** Destino do texto ao vivo (a mesa liga ao barramento; calibração e testes não passam nada). */
export type SentinelTextSink = (text: string) => void

const FENCE = "````"

/** Abertura do bloco de uma chamada de modelo: título, modelo e o bloco de código. */
export const stepOpening = (title: string, model: string) => `\n\n**${title}** · \`${model}\`\n\n${FENCE}json\n`

/** Fechamento do bloco (sempre emitido, também em erro ou cancelamento). */
export const stepClosing = () => `\n${FENCE}\n`

/** Linha de situação fora de bloco de código (diff lido, nota pelo JEV). */
export const statusLine = (text: string) => `\n\n${text}\n`

/** Passo só com o andamento (OPE-249, conferência de desvios): título e modelo, sem a resposta do modelo. */
export const stepProgress = (title: string, model: string) => statusLine(`**${title}** · \`${model}\`…`)

/**
 * Tira da saída da conferência de desvios os blocos com a resposta bruta dos modelos (4 crases, `stepOpening`), inclusive
 * um bloco ainda aberto, e deixa o andamento (títulos e linhas de situação). Vale para mesas gravadas antes da OPE-249.
 */
export function hideModelBlocks(text: string): string {
    return text.replace(new RegExp(`\\n?${FENCE}json\\n[\\s\\S]*?(?:\\n${FENCE}\\n?|$)`, "g"), "\n")
}

export const SENTINEL_STEP_TITLES = {
    split: "Dividindo o plano em itens",
    cards: "Redigindo os cards de decisão",
} as const

/** Título do lote da nota: itens do plano ou trechos do diff. */
export const scoreStepTitle = (deviation: boolean, index: number, total: number) => `Nota ${deviation ? "dos trechos" : "dos itens"} — lote ${index} de ${total}`

/** Título do lote da explicação dos desvios pelo redator (OPE-238). */
export const explainStepTitle = (index: number, total: number) => `Explicando os desvios — lote ${index} de ${total}`

/** Andamento do lote de um modelo de decisão (não gera texto, OPE-268): `model` é o `provedor/modelo`. */
export const decisionBatchStart = (model: string, index: number, total: number, size: number) => statusLine(`_Nota por ${model} — lote ${index} de ${total} (${size} ${size === 1 ? "item" : "itens"})…_`)

export const decisionBatchDone = (scored: number, size: number) => statusLine(`_${scored} de ${size} com nota._`)

export const diffReadLine = (hunks: number, files: number) => statusLine(`_Diff lido: ${hunks} ${hunks === 1 ? "trecho" : "trechos"} em ${files} ${files === 1 ? "arquivo" : "arquivos"}._`)

export const SENTINEL_AGENT_LABEL = "Agente Sentinela"

/** Título do turno do Sentinela na Saída da IA (cabeçalho, como nos outros agentes). */
export function sentinelTurnTitle(input: { kind: "triage"; planVersion: number | null } | { kind: "review"; fix: boolean }): string {
    if (input.kind === "triage") return `${SENTINEL_AGENT_LABEL} · triagem do plano${input.planVersion ? ` v${input.planVersion}` : ""}`
    return `${SENTINEL_AGENT_LABEL} · conferência de desvios${input.fix ? " (correção)" : ""}`
}

/** Modelo principal da parte da execução (cabeçalho do turno); sem configuração, `null`. */
export function sentinelTurnModel(settings: Pick<SentinelRunSettings, SentinelModelPart> | null | undefined, part: SentinelModelPart): string | null {
    const first = settings ? sentinelModelChain(settings, part)[0] : undefined
    return first ? modelRefLabel(first) : null
}

/**
 * Execução ligada na central mas indisponível (modelos sem configuração ou desconectados; OPE-248): a mesa segue sem
 * ela e avisa o dono na Saída da IA.
 */
export function sentinelUnavailableNotice(execution: "triage" | "review", reason: string): string {
    const label = execution === "triage" ? "a triagem do plano" : "a conferência de desvios"
    return `${SENTINEL_AGENT_LABEL}: ${label} está ligada, mas indisponível (${reason.replace(/\.$/, "")}); a mesa seguiu sem ela.`
}

/** Desfecho do fim do turno a partir do resultado da avaliação (interrompida quando a mesa abortou). */
export function sentinelTurnOutcome(kind: string, aborted: boolean): "succeeded" | "failed" | "interrupted" {
    if (aborted) return "interrupted"
    return kind === "failed" ? "failed" : "succeeded"
}

/** Estágios do Sentinela: o `turn-end` deles fica fora das execuções do desenvolvedor (métricas próprias). */
export const SENTINEL_TURN_STAGES = ["plan_triage", "sentinel_review"] as const
