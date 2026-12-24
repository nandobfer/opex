import type { RunState, WorkbenchStage } from "@/features/agentic/constants"
import type { TaskAgenticFlow } from "@/features/tasks/constants"
import type { DependencyReason, RelationSyncState } from "../constants"
import type { DeliveryPrRef } from "../delivery-proof"
import type { HoldReason } from "../execution/constants"
import type { EpicDivergenceDto, EpicSummaryDto, TaskRefDto } from "../types"

/**
 * Contrato do grafo de épicos (OPE-273). Módulo PURO (cliente e servidor). O estado de desenvolvimento fica no nó; a
 * posição vem sempre do layout automático (`layout.ts`).
 */

export const EPIC_NODE_KINDS = ["epic", "delivery", "external"] as const
export type EpicNodeKind = (typeof EPIC_NODE_KINDS)[number]

/** `analysis_origin` é só contrato: nada o emite nesta entrega. */
export const GRAPH_RELATION_TYPES = ["membership", "code_dependency", "analysis_origin"] as const
export type GraphRelationType = (typeof GRAPH_RELATION_TYPES)[number]

/** Mesa da entrega, com o mesmo motivo de espera da lista "Trabalhos em andamento". */
export interface GraphWorkbenchDto {
    id: string
    centralId: string
    stage: WorkbenchStage
    runState: RunState
    running: boolean
    /** Motivo (pt-BR) quando não está executando. */
    waitingFor: string | null
    /** Permissões e perguntas do agente sem resposta. */
    pendingRequests: number
    /** Decisões pedidas pelo Agente Sentinela no plano. */
    pendingDecisions: number
    /** Aguardando vaga na central. */
    waitingSlot: boolean
    error: string | null
    previewUrl: string | null
    pr: { number: number; url: string; state: string } | null
    /** Fluxo congelado na mesa: decide os passos do progresso. */
    flow: TaskAgenticFlow
    startedAt: string | null
    /** Início do turno em andamento. */
    turnStartedAt: string | null
    updatedAt: string
}

export interface GraphIssueDto {
    repo: string
    number: number
    url: string
    state: "open" | "closed"
}

/** Pré-requisito ainda pendente. */
export interface GraphBlockerDto {
    key: string
    label: string
    message: string
}

export interface GraphNodeDto {
    /** Identidade da E01: `task:<id>`, `issue:<repo>#<n>` ou `deleted:<id>`. */
    key: string
    kind: EpicNodeKind
    /** Código da tarefa ou `dono/nome#12`. */
    label: string
    title: string
    /** Resumo já gerado da tarefa, encurtado para o cartão. */
    summary: string | null
    task: TaskRefDto | null
    issue: GraphIssueDto | null
    /** Épico a que a tarefa externa pertence. */
    epic: { id: string; code: string; title: string } | null
    projectId: string | null
    projectName: string | null
    repo: string | null
    priority: string | null
    taskType: string | null
    order: number
    concluded: boolean
    cancelled: boolean
    archived: boolean
    /** Merge comprovado na branch de destino. */
    delivered: boolean
    /** Conta no progresso deste épico (externa e raiz nunca contam). */
    counted: boolean
    pr: DeliveryPrRef | null
    workbench: GraphWorkbenchDto | null
    /** Na coluna da fila da central; `position` nulo = bloqueada ou segurada pelo épico (`hold`). */
    queue: { centralId: string; position: number | null; hold: { reason: HoldReason; label: string } | null } | null
    /** Horas estimadas; `null` = sem estimativa. */
    estimateHours: number | null
    /** Só os pendentes; vazio = pode começar. */
    blockers: GraphBlockerDto[]
    sync: RelationSyncState
    syncError: string | null
}

export interface GraphEdgeDto {
    id: string
    type: GraphRelationType
    /** Quem vem antes (raiz ou bloqueadora). */
    source: string
    /** Quem vem depois (filha ou bloqueada). */
    target: string
    satisfied: boolean
    via: "delivery" | "epic" | "exception" | null
    reason: DependencyReason | null
    message: string | null
    exception: { reason: string; by: string; at: string } | null
    /** Identidade da dependência gravada (`linkVersion`); `null` = filiação ou ligação ainda não salva. */
    version: string | null
    sync: RelationSyncState
    syncError: string | null
}

export interface EpicGraphDto {
    epic: EpicSummaryDto & { repo: string | null; projectName: string | null; issue: GraphIssueDto | null }
    nodes: GraphNodeDto[]
    /** Dependências gravadas e a filiação das tarefas iniciais. */
    edges: GraphEdgeDto[]
    divergences: EpicDivergenceDto[]
    /** Muda quando filhas ou dependências mudam; conferida ao salvar a edição estrutural. */
    structureRevision: string
    fetchedAt: string
}

/** Grafo mínimo da miniatura da galeria. */
export interface MiniGraphDto {
    nodes: { key: string; kind: EpicNodeKind; tone: DeliveryTone }[]
    edges: { source: string; target: string }[]
}

export interface EpicGalleryItemDto extends EpicSummaryDto {
    projectName: string | null
    repo: string | null
    /** Mesas executando agora. */
    running: number
    /** Mesas ou entregas à espera de uma decisão do dono. */
    attention: number
    lastActivityAt: string | null
    graph: MiniGraphDto
}

export interface EpicGalleryDto {
    items: EpicGalleryItemDto[]
    fetchedAt: string
}

/** Tom visual do estado; as classes ficam no componente. */
export type DeliveryTone = "muted" | "available" | "blocked" | "running" | "attention" | "review" | "error" | "done"
