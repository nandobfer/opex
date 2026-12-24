import { WORKBENCH_STAGE_LABELS, type WorkbenchStage } from "@/features/agentic/constants"
import type { DeliveryTone, GraphNodeDto, GraphWorkbenchDto } from "./types"

/** Estado de uma entrega no grafo (módulo puro). A prontidão vem pronta da E01 (`blockers`): aqui só se escolhe o que mostrar. */

export type DeliveryStateId =
    | "cancelled"
    | "archived"
    | "delivered"
    | "concluded_unproven"
    | "working"
    | "waiting_slot"
    | "waiting_build"
    | "plan_ready"
    | "needs_decision"
    | "preview_ready"
    | "pr_open"
    | "failed"
    | "workbench_done"
    | "queued"
    | "blocked"
    | "available"

export type PrimaryActionId = "view-dependencies" | "start" | "view-queue" | "follow" | "review-plan" | "resolve" | "open-preview" | "open-pr" | "view-error" | "view-delivery" | "view-history"

export interface DeliveryState {
    id: DeliveryStateId
    label: string
    tone: DeliveryTone
    action: PrimaryActionId
    /** Aviso extra: mesa aberta com pré-requisito pendente. */
    warning: string | null
}

type StateBase = Omit<DeliveryState, "warning">

/** O que cada etapa mostra quando a mesa não falhou nem espera vaga ou resposta. Etapa nova sem entrada é erro de tipo. */
const STAGE_STATES: Record<WorkbenchStage, Omit<StateBase, "label">> = {
    refining: { id: "working", tone: "running", action: "follow" },
    spec_ready: { id: "needs_decision", tone: "attention", action: "resolve" },
    planning: { id: "working", tone: "running", action: "follow" },
    plan_triage: { id: "working", tone: "running", action: "follow" },
    plan_review: { id: "plan_ready", tone: "review", action: "review-plan" },
    implementing: { id: "working", tone: "running", action: "follow" },
    sentinel_review: { id: "working", tone: "running", action: "follow" },
    sentinel_blocked: { id: "needs_decision", tone: "attention", action: "resolve" },
    adversarial_review: { id: "working", tone: "running", action: "follow" },
    adversarial_blocked: { id: "needs_decision", tone: "attention", action: "resolve" },
    build_queued: { id: "waiting_build", tone: "running", action: "follow" },
    building: { id: "working", tone: "running", action: "follow" },
    preview: { id: "preview_ready", tone: "review", action: "open-preview" },
    opening_pr: { id: "working", tone: "running", action: "follow" },
    pr_open: { id: "pr_open", tone: "review", action: "open-pr" },
    changes_requested: { id: "needs_decision", tone: "attention", action: "resolve" },
    resolving_conflicts: { id: "working", tone: "running", action: "follow" },
    fixing_ci: { id: "working", tone: "running", action: "follow" },
    merging_pr: { id: "working", tone: "running", action: "follow" },
    deleting_pr_branch: { id: "working", tone: "running", action: "follow" },
    finishing: { id: "working", tone: "running", action: "follow" },
    done: { id: "workbench_done", tone: "muted", action: "follow" },
}

export function workbenchState(workbench: GraphWorkbenchDto): StateBase {
    const label = WORKBENCH_STAGE_LABELS[workbench.stage]
    // Mesma ordem de `workbenchWaitingReason`: vaga, falha e só então as pendências.
    if (workbench.waitingSlot) return { id: "waiting_slot", label: "Aguardando vaga", tone: "muted", action: "follow" }
    if (workbench.runState === "failed") return { id: "failed", label: `Falhou: ${label.toLowerCase()}`, tone: "error", action: "view-error" }
    if (workbench.runState === "interrupted") return { id: "failed", label: `Interrompida: ${label.toLowerCase()}`, tone: "error", action: "view-error" }
    if (workbench.pendingRequests > 0) return { id: "needs_decision", label: "Aguardando sua resposta", tone: "attention", action: "resolve" }
    if (workbench.stage === "plan_review" && workbench.pendingDecisions > 0) return { id: "needs_decision", label: "Decisões no plano", tone: "attention", action: "resolve" }
    const state = STAGE_STATES[workbench.stage]
    // Prévia sem endereço ou PR ainda sem link: a mesa mostra o que falta.
    if (state.action === "open-preview" && !workbench.previewUrl) return { ...state, label, action: "follow" }
    if (state.action === "open-pr" && !workbench.pr) return { ...state, label, action: "follow" }
    return { ...state, label }
}

type StateInput = Pick<GraphNodeDto, "concluded" | "cancelled" | "archived" | "delivered" | "workbench" | "queue" | "blockers">

/** Mesa aberta (a concluída só conta enquanto espera vaga para reabrir). */
export const hasActiveWorkbench = (node: Pick<GraphNodeDto, "workbench">) => Boolean(node.workbench && (node.workbench.stage !== "done" || node.workbench.waitingSlot))

export function deliveryStateOf(node: StateInput): DeliveryState {
    const none = { warning: null }
    if (node.cancelled && !node.delivered) return { id: "cancelled", label: "Cancelada", tone: "muted", action: "view-history", ...none }
    if (node.archived && !node.concluded) return { id: "archived", label: "Arquivada", tone: "muted", action: "view-history", ...none }
    if (node.concluded && node.delivered) return { id: "delivered", label: "Entregue", tone: "done", action: "view-delivery", ...none }
    if (node.concluded) return { id: "concluded_unproven", label: "Concluída sem merge comprovado", tone: "attention", action: "view-delivery", ...none }
    if (node.workbench && hasActiveWorkbench(node)) {
        const warning = node.blockers.length ? `Mesa aberta com pré-requisito pendente: ${node.blockers.map((item) => item.label).join(", ")}` : null
        return { ...workbenchState(node.workbench), warning }
    }
    if (node.queue) {
        const { position, hold } = node.queue
        if (hold) return { id: "queued", label: hold.label, tone: hold.reason === "attempts" ? "error" : "muted", action: "view-queue", ...none }
        // Bloqueada na fila não disputa vaga: o que falta é o pré-requisito.
        if (position === null && node.blockers.length) return { id: "blocked", label: "Bloqueada na fila", tone: "blocked", action: "view-dependencies", ...none }
        return { id: "queued", label: position ? `Na fila (#${position})` : "Na fila", tone: "muted", action: "view-queue", ...none }
    }
    if (node.workbench) return { ...workbenchState(node.workbench), label: "Mesa concluída", ...none }
    if (node.blockers.length) return { id: "blocked", label: "Bloqueada", tone: "blocked", action: "view-dependencies", ...none }
    return { id: "available", label: "Disponível", tone: "available", action: "start", ...none }
}

/** Estado de qualquer nó. A externa não se inicia por este épico: sem mesa nem bloqueio, só está em aberto. */
export function nodeStateOf(node: GraphNodeDto): DeliveryState {
    const state = deliveryStateOf(node)
    if (node.kind !== "external") return state
    if (node.delivered) return { ...state, id: "delivered", label: "Entregue", tone: "done", action: "view-delivery", warning: null }
    return state.id === "available" ? { ...state, label: node.key.startsWith("deleted:") ? "Excluída" : "Em aberto", tone: "muted", action: "view-dependencies" } : state
}

/** Terminou para o épico: concluída, cancelada ou arquivada. */
export const isFinished = (node: Pick<GraphNodeDto, "concluded" | "cancelled" | "archived">) => node.concluded || node.cancelled || node.archived

/** Estados que esperam uma ação do dono (contador da galeria). */
const ATTENTION: ReadonlySet<DeliveryStateId> = new Set(["needs_decision", "plan_ready", "preview_ready", "failed"])
export const needsAttention = (state: Pick<DeliveryState, "id">) => ATTENTION.has(state.id)
