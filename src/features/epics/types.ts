import type { ColumnIcon } from "@/features/tasks/board"
import type { EpicOperationItemStatus, EpicOperationStatus, EpicStatus } from "@/lib/db/models/Epic"
import type { MonitorState } from "@/features/prognostic-agent/monitor/constants"
import type { DependencyReason, RelationSyncState } from "./constants"
import type { DeliveryPrRef } from "./delivery-proof"
import type { DevelopmentState } from "./development-state"
import type { EpicExecutionSummaryDto } from "./execution/types"
import type { EpicProgress } from "./progress"

export interface TaskRefDto {
    id: string
    code: string
    title: string
    columnId: string
    archived: boolean
    isEpic: boolean
}

export interface ExternalIssueDto {
    repo: string
    number: number
    url: string
    title: string
}

/** Uma dependência com a situação calculada na leitura. */
export interface DependencyStateDto {
    id: string
    /** Tarefa que depende. */
    taskId: string
    blockerKey: string
    label: string
    /** Tarefa bloqueadora (`null` = issue externa ou bloqueadora excluída). */
    task: TaskRefDto | null
    issue: ExternalIssueDto | null
    satisfied: boolean
    via: "delivery" | "epic" | "exception" | null
    reason: DependencyReason | null
    message: string | null
    pr: DeliveryPrRef | null
    exception: { reason: string; by: string; at: string } | null
    /** Última consulta ao GitHub sobre a entrega. */
    checkedAt: string | null
}

export interface DependencyWithSyncDto extends DependencyStateDto {
    sync: RelationSyncState
    syncError: string | null
}

/** Dependências de uma tarefa: o que a bloqueia e o que ela desbloqueia. */
export interface TaskDependenciesDto {
    taskId: string
    /** Só filha de épico tem o início travado; na avulsa as dependências são informativas. */
    enforced: boolean
    blocked: boolean
    /** Mesa em andamento (a dependência nova só avisa, não interrompe). */
    workbenchActive: boolean
    blockers: DependencyWithSyncDto[]
    unlocks: { task: TaskRefDto; satisfied: boolean }[]
}

/** Identificação do épico nos cards, na tabela e nos filtros. */
export interface EpicRefDto {
    /** Id da tarefa principal. */
    id: string
    code: string
    title: string
    color: string
    icon: ColumnIcon
    status: EpicStatus
}

export interface EpicSummaryDto extends EpicRefDto {
    columnKey: string | null
    columnName: string
    projectId: string
    progress: EpicProgress
    /** Pior situação entre os vínculos do épico com o GitHub. */
    sync: RelationSyncState
    checkedAt: string | null
    concludedAt: string | null
    execution: EpicExecutionSummaryDto
    development: DevelopmentState
    /** Acompanhamento contínuo do Agente Prognóstico. */
    monitoring: MonitorState
}

export interface EpicChildDto {
    task: TaskRefDto
    order: number
    projectName: string | null
    taskType: string | null
    priority: string
    issue: { repo: string; number: number; url: string; state: "open" | "closed" } | null
    concluded: boolean
    cancelled: boolean
    /** Conta no progresso (canceladas e arquivadas sem concluir ficam de fora). */
    counted: boolean
    delivered: boolean
    pr: DeliveryPrRef | null
    /** Etapa da mesa (`null` = sem mesa). */
    workbench: { id: string; stage: string; running: boolean } | null
    blocked: boolean
    blockers: { label: string; message: string }[]
    /** Entrega comprovada, mas a tarefa voltou a ficar aberta. */
    reopenedAfterDelivery: boolean
    sync: RelationSyncState
    syncError: string | null
}

export interface EpicDivergenceDto {
    key: string
    kind: "sub_issue" | "blocked_by" | "root_state"
    label: string
    message: string
    divergence: "missing_on_github" | "extra_on_github" | "closed_on_github" | "reopened_on_github"
}

export interface EpicDetailDto extends EpicSummaryDto {
    children: EpicChildDto[]
    divergences: EpicDivergenceDto[]
    checkError: string | null
    issue: { repo: string; number: number; url: string; state: "open" | "closed" } | null
    archivedAt: string | null
    /** Projeto da observabilidade ligado ao repositório do épico. */
    observedProject: { id: string; name: string } | null
}

/** Bloqueio de uma tarefa nas listas (só filhas de épico com início travado). */
export interface TaskBlockDto {
    label: string
    message: string
}

export interface EpicListDto {
    epics: EpicSummaryDto[]
    /** Tarefa → bloqueios que impedem o início. */
    blocks: Record<string, TaskBlockDto[]>
    /** Filhas abertas, sem mesa e sem pré-requisito pendente. */
    available: string[]
    fetchedAt: string
}

export interface EpicOperationDto {
    key: string
    kind: "create" | "convert" | "structure" | "proposals"
    status: EpicOperationStatus
    epicTaskId: string | null
    epicCode: string | null
    items: { key: string; label: string; status: EpicOperationItemStatus; taskId: string | null; error: string | null }[]
    error: string | null
    /** Outro processo ainda está executando. */
    running: boolean
}

/** De onde veio uma candidata da conversão. */
export type ConversionOrigin = "sub_issue" | "index" | "declares" | "blocking" | "mention" | "column"

export interface ConversionDependencyDto {
    /** Outra candidata (`item:<key>`) ou uma tarefa/issue de fora. */
    blocker: string
    label: string
    sources: ("opex" | "github" | "index" | "text")[]
}

export interface ConversionCandidateDto {
    /** Identificador do item na conversão. */
    key: string
    task: TaskRefDto | null
    issue: ExternalIssueDto | null
    title: string
    projectName: string | null
    columnName: string | null
    concluded: boolean
    /** Apelido na tabela do índice (`P05`). */
    alias: string | null
    origins: ConversionOrigin[]
    selected: boolean
    /** Épico atual (entrar neste é uma transferência). */
    currentEpic: { id: string; code: string } | null
    /** Impede a seleção. */
    conflict: string | null
    dependencies: ConversionDependencyDto[]
    /** Dependências escritas que não viraram tarefa: ligação manual. */
    unresolved: string[]
    /** Sub-issue escolhida na criação: a issue de fora do Opex que é o pai dela hoje (deixa de ser). */
    githubParent?: string | null
}

/** Sub-issues de uma issue, no assistente de criação. */
export interface SubIssuesDto {
    issue: ExternalIssueDto
    candidates: ConversionCandidateDto[]
    warnings: string[]
}

export interface ConversionPreviewDto {
    task: TaskRefDto
    issue: ExternalIssueDto | null
    projectId: string
    projectName: string | null
    suggestion: { color: string; icon: ColumnIcon; columnName: string; column: { mode: "new" } | { mode: "existing"; key: string } | { mode: "none" }; concluded: boolean }
    /** Colunas do quadro; `conflict` impede usá-la como a do épico. */
    columns: { key: string; name: string; conflict: string | null }[]
    candidates: ConversionCandidateDto[]
    /** Situação de cada bloqueadora citada (`task:`/`issue:`): o que ficará bloqueado e por quê. */
    blockers: Record<string, { satisfied: boolean; message: string | null }>
    /** Impedem a conversão. */
    problems: string[]
    warnings: string[]
}

/** Payload de `epic-updated`. */
export interface EpicUpdatedEvent {
    epicId: string
    change: string
}

/** Payload de `task-dependencies-updated`. */
export interface TaskDependenciesUpdatedEvent {
    taskIds: string[]
}
