import type { WorkbenchStage } from "@/features/agentic/constants"
import { deliveryStateOf, hasActiveWorkbench } from "../graph/delivery-state"
import type { GraphNodeDto } from "../graph/types"
import { INELIGIBLE_LABELS } from "./eligibility"
import type { EpicTaskExecutionDto } from "./types"

/** "Precisa de mim": o que só anda com uma ação do dono (módulo PURO). A ordem é a de quem segura mais o épico. */

export type AttentionKind = "failure" | "question" | "review" | "conflict" | "plan" | "spec" | "preview" | "pr" | "dispatch" | "unproven" | "divergence"

export const ATTENTION_LABELS: Record<AttentionKind, string> = {
    failure: "Mesa parada por falha",
    question: "Pergunta do agente",
    review: "Revisão bloqueada",
    conflict: "PR pede correção",
    plan: "Plano para aprovar",
    spec: "Especificação para conferir",
    preview: "Prévia para testar",
    pr: "PR espera o merge",
    dispatch: "Mesa não abriu",
    unproven: "Sem merge comprovado",
    divergence: "Diferença com o GitHub",
}

const ORDER = Object.keys(ATTENTION_LABELS) as AttentionKind[]

const STAGE_KINDS: Partial<Record<WorkbenchStage, AttentionKind>> = {
    spec_ready: "spec",
    plan_review: "plan",
    sentinel_blocked: "review",
    adversarial_blocked: "review",
    changes_requested: "conflict",
    preview: "preview",
    pr_open: "pr",
}

export interface AttentionItem {
    /** Nó do grafo. */
    key: string
    kind: AttentionKind
    label: string
    detail: string
}

function workbenchKind(node: GraphNodeDto): AttentionKind | null {
    const { workbench } = node
    if (!workbench || !hasActiveWorkbench(node) || workbench.waitingSlot) return null
    if (workbench.runState === "failed" || workbench.runState === "interrupted") return "failure"
    if (workbench.pendingRequests > 0) return "question"
    return STAGE_KINDS[workbench.stage] ?? null
}

export interface AttentionInput {
    nodes: readonly GraphNodeDto[]
    tasks: readonly EpicTaskExecutionDto[]
    divergences: number
}

export function attentionItems({ nodes, tasks, divergences }: AttentionInput): AttentionItem[] {
    const failed = new Set(tasks.filter((task) => task.ineligible === "failed").map((task) => task.taskId))
    const items = nodes.flatMap((node): AttentionItem[] => {
        if (node.kind === "epic") return divergences ? [{ key: node.key, kind: "divergence", label: node.label, detail: divergences === 1 ? "1 diferença para decidir" : `${divergences} diferenças para decidir` }] : []
        if (node.kind !== "delivery") return []
        const state = deliveryStateOf(node)
        if (state.id === "concluded_unproven") return [{ key: node.key, kind: "unproven", label: node.label, detail: state.label }]
        if (node.concluded || node.cancelled || node.archived) return []
        const kind = workbenchKind(node)
        if (kind) return [{ key: node.key, kind, label: node.label, detail: node.workbench?.error ?? state.label }]
        return node.task && failed.has(node.task.id) ? [{ key: node.key, kind: "dispatch", label: node.label, detail: INELIGIBLE_LABELS.failed }] : []
    })
    return items.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || a.label.localeCompare(b.label, "pt-BR", { numeric: true }))
}

/** Próximo item a partir do atual, dando a volta. Sem atual, começa por uma das pontas. */
export function stepAttention(items: readonly AttentionItem[], current: string | null, step: 1 | -1): AttentionItem | null {
    if (!items.length) return null
    const index = items.findIndex((item) => item.key === current)
    if (index < 0) return step === 1 ? items[0]! : items.at(-1)!
    return items[(index + step + items.length) % items.length]!
}
