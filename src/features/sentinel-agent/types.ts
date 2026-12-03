import type { AiFeatureAvailability } from "@/features/ai/types"
import type { CalibrationState, DecisionKind, DeviationAnswerKind, DeviationMode, EvaluationKind, EvaluationState, HunkClass, ReviewOutcome, SentinelCategory, SentinelExecution, TriageOutcome } from "./constants"
import type { CalibrationStartInput, SentinelSettings } from "./schemas"

/** Tipos do Agente Sentinela compartilhados entre o banco, a API e a tela (OPE-232). */

export interface DecisionOption {
    id: string
    label: string
    description: string | null
}

/** Quem deu a resposta: o dono, a recomendada pré-selecionada (D8) ou uma versão anterior do plano. */
export type DecisionAnswerSource = "owner" | "recommended" | "reused"

export interface DecisionAnswer {
    optionIds: string[]
    otherText: string | null
    freeText: string | null
    source: DecisionAnswerSource
    answeredAt: string | null
}

export type DecisionStatus = "pending" | "answered" | "reused"

export interface PlanDecision {
    id: string
    question: string
    /** Contexto curto (por que importa); o trecho do plano fica no item. */
    context: string | null
    kind: DecisionKind
    options: DecisionOption[]
    /** O que o plano já adotou (pré-selecionada). Vazio na resposta livre. */
    recommendedIds: string[]
    answer: DecisionAnswer | null
    status: DecisionStatus
    /** Resposta reaproveitada de uma versão anterior do plano. */
    reusedFrom: { triageId: string; planVersion: number } | null
}

export type ForcedBy = "topic" | "path" | null

/** Item do plano avaliado (trecho literal com os offsets no texto da versão). */
export interface PlanItem {
    id: string
    excerpt: string
    summary: string
    start: number
    end: number
    heading: string | null
    hash: string
    /** Nota em % (0–100); `null` quando a nota falhou para o item. */
    score: number | null
    categories: SentinelCategory[]
    topics: string[]
    paths: string[]
    reason: string | null
    forcedBy: ForcedBy
    decision: PlanDecision | null
    /** O item aplica uma decisão de versão anterior (não é perguntado de novo). */
    decidedIn: number | null
    /**
     * Qual decisão o item aplica (OPE-248): a triagem e o id da decisão de origem, para a conferência receber a
     * resposta que o dono deu. Ausente nas triagens anteriores.
     */
    decidedFrom?: { triageId: string; decisionId: string } | null
}

export interface DeviationAnswer {
    answer: DeviationAnswerKind
    text: string | null
    answeredAt: string
}

/**
 * Explicação de um desvio em linguagem natural, redigida pelo redator (OPE-238, R3): três partes rotuladas no card
 * e no que vai ao planejador. Segredos removidos antes de gravar.
 */
export interface DeviationExplanation {
    /** O que o plano aprovado previa (ou que não falava disso). */
    planned: string
    /** O que a implementação fez de diferente. */
    changed: string
    /** O efeito prático no comportamento ou na regra de negócio. */
    effect: string
}

/** Trecho do diff avaliado. */
export interface ReviewHunk {
    id: string
    file: string
    oldStart: number
    oldLines: number
    newStart: number
    newLines: number
    /** Linhas do trecho (+/-/contexto), cortadas no limite. */
    text: string
    hash: string
    score: number | null
    categories: SentinelCategory[]
    topics: string[]
    /** "O plano aprovado descreve esta mudança?" (0–1). */
    inPlan: number | null
    reason: string | null
    forcedBy: ForcedBy
    cls: HunkClass
    answer: DeviationAnswer | null
    /** Só nos desvios (OPE-238). Ausente nas conferências antigas e `null` quando o redator não explicou. */
    explanation?: DeviationExplanation | null
}

/**
 * O que ficou fora da avaliação do plano (revisão adversária da OPE-232, F4): nada some sem contagem.
 * `discarded` = itens do redator cujo trecho não existe no plano; `cut` = itens além do teto; `pathItems` =
 * itens criados pelo código para um caminho obrigatório citado no plano que o redator não cobriu; `unscored`
 * = itens sem nota (falha do JEV/modelo no item).
 */
export interface TriageCoverage {
    proposed: number
    discarded: number
    cut: number
    pathItems: number
    unscored: number
}

/**
 * Trechos do diff sem nota (não avaliados), arquivos fora da conferência (lockfiles e gerados) e arquivos cuja seção
 * do diff não pôde ser lida (ex.: cortada no teto; revisão da prévia).
 */
export interface ReviewCoverage {
    unscored: number
    excludedFiles: number
    unreadableFiles: string[]
}

/** Troca de modelo pela corrente de fallback do Sentinela (D12): `from`/`to` em `provedor/modelo`. */
export interface ModelSwitch {
    part: "writer" | "scorer"
    from: string
    to: string
    reason: string
    /** Posição do fallback que assumiu (1 = primeiro) e quantos a corrente tem. */
    index: number
    total: number
    at: string
}

export interface DecisionCounts {
    total: number
    decided: number
    pending: number
    differs: number
}

export interface DeviationCounts {
    hunks: number
    deviations: number
    flagged: number
    pending: number
    kept: number
    changed: number
}

export interface SentinelTriageDto {
    id: string
    workbenchId: string
    centralId: string
    taskId: string
    taskCode: string
    taskTitle: string
    planVersion: number
    state: EvaluationState
    outcome: TriageOutcome | null
    error: string | null
    threshold: number
    scorer: string | null
    /** Redator principal configurado na abertura (OPE-248); `null` nas triagens antigas. */
    writer: string | null
    /** Modelos que de fato responderam, por parte (F6); `null` nas avaliações anteriores ao registro. */
    modelsUsed?: { writer: string[]; scorer: string[] } | null
    items: PlanItem[]
    counts: DecisionCounts
    coverage: TriageCoverage
    modelSwitches: ModelSwitch[]
    costUsd: number
    durationMs: number | null
    createdAt: string
    finishedAt: string | null
}

export interface SentinelReviewDto {
    id: string
    workbenchId: string
    centralId: string
    taskId: string
    taskCode: string
    taskTitle: string
    planVersion: number | null
    scope: "full" | "fix"
    baseRef: string | null
    headSha: string | null
    mode: DeviationMode
    state: EvaluationState
    outcome: ReviewOutcome | null
    error: string | null
    threshold: number
    scorer: string | null
    /** Redator principal configurado na abertura (OPE-248); `null` nas conferências antigas. */
    writer: string | null
    /** Modelos que de fato responderam, por parte (F6); `null` nas avaliações anteriores ao registro. */
    modelsUsed?: { writer: string[]; scorer: string[] } | null
    hunks: ReviewHunk[]
    counts: DeviationCounts
    coverage: ReviewCoverage
    truncated: boolean
    modelSwitches: ModelSwitch[]
    costUsd: number
    durationMs: number | null
    createdAt: string
    finishedAt: string | null
}

/** Resumo do Sentinela na mesa (`WorkbenchDto.sentinel`). */
export interface WorkbenchSentinelDto {
    /** Alguma execução se aplica à central. */
    applies: boolean
    /** Execuções que se aplicam à central (OPE-248). */
    executions: Record<SentinelExecution, boolean>
    triage: { id: string; planVersion: number; state: EvaluationState; outcome: TriageOutcome | null; total: number; pending: number; differs: number } | null
    review: { id: string; state: EvaluationState; outcome: ReviewOutcome | null; deviations: number; pending: number; changed: number } | null
}

export interface SentinelWorkbenchDto {
    triages: SentinelTriageDto[]
    reviews: SentinelReviewDto[]
    humanReview: HumanReviewItem[]
}

/**
 * Trecho de nota alta para a "Revisão humana" (mesa e PR). `file`/`lines` só vão para a tabela do PR (OPE-249, P3);
 * a mesa mostra a explicação ou o motivo, em linguagem natural.
 */
export interface HumanReviewItem {
    file: string
    lines: string
    score: number
    reason: string | null
    deviation: boolean
    /**
     * O dono aprovou o desvio ("Manter a mudança", inclusive pelo "Aprovar e seguir") ou ele foi reaproveitado de uma
     * aprovação anterior (`carried`). Desvio sem isso só foi sinalizado (ex.: modo Só sinalizar). OPE-249.
     */
    approved?: boolean
    explanation?: DeviationExplanation | null
}

export interface SentinelSettingsDto {
    settings: SentinelSettings
    isDefault: boolean
    availability: AiFeatureAvailability
    /** Disponibilidade de cada execução (OPE-248), no topo da seção dela. */
    executions: Record<SentinelExecution, AiFeatureAvailability>
    updatedAt: string | null
    /** Revisão da configuração carregada: o salvar a devolve, e uma configuração mudada desde então é recusada (409). */
    revision: number | null
}

export interface CalibrationThresholdRow {
    threshold: number
    /** Planos com pedido de revisão do dono que teriam ≥ 1 decisão (0–1). */
    planRecall: number | null
    /** Planos aprovados sem revisão que teriam ≥ 1 decisão (0–1). */
    planNoise: number | null
    decisionsPerPlan: number | null
    /** Trechos com achado bloqueante do Adversário que parariam a mesa pela tabela da conferência (0–1; F5). */
    deviationRecall: number | null
    /** Trechos sem achado que parariam a mesa (0–1). */
    deviationNoise: number | null
}

export interface CalibrationReport {
    plans: { evaluated: number; revised: number; approved: number; failed: number }
    deviations: { mesas: number; hunks: number; withFindings: number; failed: number }
    rows: CalibrationThresholdRow[]
    /** Sugestão única de antes da OPE-248 (planos + desvios somados). */
    suggestedThreshold: number | null
    reason: string
    /** Sugestão por execução (OPE-248): a triagem pelos planos, a conferência pelos trechos. */
    suggested: Record<SentinelExecution, ThresholdSuggestion>
    notes: string[]
}

export interface ThresholdSuggestion {
    threshold: number | null
    reason: string
}

export interface CalibrationDto {
    id: string
    state: CalibrationState
    params: CalibrationStartInput
    progress: { done: number; total: number; step: string | null }
    report: CalibrationReport | null
    error: string | null
    costUsd: number
    /** Limiar aplicado por execução (o `appliedThreshold` antigo é lido como o da triagem). */
    appliedThresholds: Record<SentinelExecution, number | null>
    createdAt: string
    finishedAt: string | null
}

export interface CalibrationEstimateDto {
    plans: number
    mesas: number
    calls: number
}

export interface EvaluationListItemDto {
    id: string
    kind: EvaluationKind
    workbenchId: string
    taskId: string
    taskCode: string
    taskTitle: string
    centralId: string
    state: EvaluationState
    outcome: TriageOutcome | ReviewOutcome | null
    summary: string
    costUsd: number
    durationMs: number | null
    createdAt: string
}

export interface EvaluationListDto {
    items: EvaluationListItemDto[]
    page: number
    limit: number
    total: number
    totalPages: number
    centrals: { id: string; projectName: string }[]
}
