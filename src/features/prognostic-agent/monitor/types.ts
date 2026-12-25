import type { BillingKind } from "./logic/billing"
import type { MonitorState, NoticeKind, WaitReason } from "./constants"
import type { MonitorConfig } from "./schemas"
import type { PrognosticEngine, RunStatus, RunTrigger, Severity } from "../constants"
import type { EngineCheckDto, EvidenceCheckDto } from "../types"

export interface WaitDto {
    reason: WaitReason
    message: string
    /** `null` = só depois de uma ação do dono. */
    nextAt: string | null
}

/** Origem da cobrança como o dono a vê: sem segredo nem resumo de cada um. */
export interface BillingDto {
    /** Resumo irreversível da origem inteira. */
    fingerprint: string
    engine: PrognosticEngine
    providerLabel: string
    kind: BillingKind
    /** Chaves ou contas em uso, com o plano. */
    accounts: { name: string; plan: string }[]
    /** O que o Opex não consegue garantir sobre a cobrança. */
    warning: string | null
}

export interface NoticeDto {
    key: string
    kind: NoticeKind
    title: string
    message: string
    severity: Severity | null
    /** Análise e achado para onde o aviso leva. */
    runId: string | null
    findingId: string | null
    at: string
}

export interface MonitorSpendDto {
    /** Início do mês, em São Paulo. */
    from: string
    tokens: number
    /** `null` = há análise com custo que não dá para conferir. */
    usd: number | null
    runs: number
}

export interface MonitorDto {
    epicId: string
    state: MonitorState
    /** Configurado ao menos uma vez. */
    config: MonitorConfig | null
    nextAt: string | null
    /** Publicação que marcou a próxima reavaliação. */
    publicationAt: string | null
    wait: WaitDto | null
    checkedAt: string | null
    /** O que faltava em cada entrega na última conferência. */
    checks: EvidenceCheckDto[]
    lastRun: { id: string; status: RunStatus; trigger: RunTrigger; at: string } | null
    activeRunId: string | null
    spend: MonitorSpendDto
    notices: NoticeDto[]
    engine: EngineCheckDto & { engine: PrognosticEngine; providerLabel: string; modelLabel: string; maxTokens: number; maxCostUsd: number | null }
    /** Origem que a próxima análise usaria; `null` = o motor não está configurado. */
    billing: BillingDto | null
    /** A origem atual é a autorizada pelo dono. */
    authorized: boolean
    /** Nova tentativa pendente com a configuração de antes da troca; a cobrança acima é a do próximo ciclo. */
    retry: { providerLabel: string; modelLabel: string } | null
    /** O orçamento em dólares é obrigatório nesta origem. */
    usdRequired: boolean
    /** Esta tela é de uma prévia: a rotina não roda aqui, mas o que for salvo vale no Opex original. */
    preview: boolean
}

export interface MonitorEvent {
    epicId: string
    notice?: string
}
