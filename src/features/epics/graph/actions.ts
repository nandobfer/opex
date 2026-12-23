import { deliveryStateOf, hasActiveWorkbench, isFinished, type PrimaryActionId } from "./delivery-state"
import type { GraphNodeDto } from "./types"

/** Ações de um nó (módulo puro). Uma lista só alimenta o botão do cartão, o menu, o painel e a lista do celular. */

export type GraphActionId =
    | PrimaryActionId
    | "open-epic"
    | "open-task"
    | "open-issue"
    | "open-workbench"
    | "focus-chain"
    | "add-dependency"
    | "create-dependent"
    | "link-existing"
    | "transfer"
    | "unlink"
    | "archive"

export const GRAPH_ACTION_LABELS: Record<GraphActionId, string> = {
    "view-dependencies": "Ver dependências",
    start: "Iniciar mesa",
    "view-queue": "Ver posição",
    follow: "Acompanhar",
    "review-plan": "Revisar plano",
    resolve: "Resolver",
    "open-preview": "Abrir ambiente",
    "open-pr": "Abrir PR",
    "view-error": "Ver erro",
    "view-delivery": "Ver entrega",
    "view-history": "Ver histórico",
    "open-epic": "Abrir o épico",
    "open-task": "Abrir a tarefa",
    "open-issue": "Abrir a issue",
    "open-workbench": "Abrir a mesa",
    "focus-chain": "Focar na cadeia",
    "add-dependency": "Adicionar pré-requisito",
    "create-dependent": "Criar dependente",
    "link-existing": "Vincular tarefa existente",
    transfer: "Transferir para outro épico",
    unlink: "Desvincular do épico",
    archive: "Arquivar tarefa",
}

export type GraphActionGroup = "primary" | "open" | "view" | "structure" | "danger"

export interface GraphAction {
    id: GraphActionId
    label: string
    group: GraphActionGroup
    /** Pede confirmação antes de executar. */
    confirm: boolean
}

const CONFIRMED: ReadonlySet<GraphActionId> = new Set(["transfer", "unlink", "archive"])
const action = (id: GraphActionId, group: GraphActionGroup): GraphAction => ({ id, label: GRAPH_ACTION_LABELS[id], group, confirm: CONFIRMED.has(id) })

export interface ActionContext {
    /** Épico ativo: concluído e arquivado não aceitam mudança estrutural. */
    epicActive: boolean
}

/** Ação principal do cartão. A raiz nunca abre mesa; a externa leva para onde ela vive. */
export function primaryAction(node: GraphNodeDto): GraphAction | null {
    if (node.kind === "epic") return null
    if (node.kind === "external") return node.epic ? action("open-epic", "primary") : node.task ? action("open-task", "primary") : node.issue ? action("open-issue", "primary") : null
    return action(deliveryStateOf(node).action, "primary")
}

export function nodeActions(node: GraphNodeDto, { epicActive }: ActionContext): GraphAction[] {
    const primary = primaryAction(node)
    const list: GraphAction[] = primary ? [primary] : []
    const add = (id: GraphActionId, group: GraphActionGroup) => {
        if (!list.some((item) => item.id === id)) list.push(action(id, group))
    }
    if (node.workbench && primary?.id !== "follow") add("open-workbench", "open")
    if (node.task) add("open-task", "open")
    if (node.issue) add("open-issue", "open")
    add("focus-chain", "view")
    if (node.kind !== "epic") add("view-dependencies", "view")
    if (!epicActive) return list
    if (node.kind === "epic") {
        add("create-dependent", "structure")
        add("link-existing", "structure")
        return list
    }
    if (node.kind === "external") {
        add("create-dependent", "structure")
        return list
    }
    if (!isFinished(node)) add("add-dependency", "structure")
    add("create-dependent", "structure")
    add("transfer", "danger")
    add("unlink", "danger")
    if (!node.archived && !hasActiveWorkbench(node)) add("archive", "danger")
    return list
}

/** Rótulo de "Criar dependente" na raiz: a tarefa nova só entra no épico, sem bloqueio. */
export const actionLabel = (item: Pick<GraphAction, "id" | "label">, node: Pick<GraphNodeDto, "kind">) => (item.id === "create-dependent" && node.kind === "epic" ? "Criar tarefa no épico" : item.label)
