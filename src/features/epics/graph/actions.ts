import { deliveryStateOf, hasActiveWorkbench, isFinished, type PrimaryActionId } from "./delivery-state"
import type { GraphNodeDto } from "./types"

/** Ações de um nó (módulo puro). Uma lista só alimenta o botão do cartão, o menu, o painel e a lista do celular. */

export type GraphActionId =
    | PrimaryActionId
    | "open-epic"
    | "open-task"
    | "open-issue"
    | "open-workbench"
    | "refine"
    | "edit-details"
    | "focus-chain"
    | "add-dependency"
    | "create-dependent"
    | "link-existing"
    | "transfer"
    | "unlink"
    | "archive"
    | "edit-epic"
    | "sync-epic"
    | "conclude-epic"
    | "reopen-epic"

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
    refine: "Refinar tarefa",
    "edit-details": "Prioridade e fluxo",
    "focus-chain": "Focar na cadeia",
    "add-dependency": "Adicionar pré-requisito",
    "create-dependent": "Criar dependente",
    "link-existing": "Vincular tarefa existente",
    transfer: "Transferir para outro épico",
    unlink: "Desvincular do épico",
    archive: "Arquivar tarefa",
    "edit-epic": "Editar o épico",
    "sync-epic": "Sincronizar com o GitHub",
    "conclude-epic": "Concluir épico",
    "reopen-epic": "Retomar desenvolvimento",
}

export type GraphActionGroup = "primary" | "open" | "view" | "structure" | "epic" | "danger"

export interface GraphAction {
    id: GraphActionId
    label: string
    group: GraphActionGroup
    /** Pede confirmação antes de executar. */
    confirm: boolean
}

const CONFIRMED: ReadonlySet<GraphActionId> = new Set(["transfer", "unlink", "archive", "conclude-epic", "reopen-epic"])
const action = (id: GraphActionId, group: GraphActionGroup): GraphAction => ({ id, label: GRAPH_ACTION_LABELS[id], group, confirm: CONFIRMED.has(id) })

export interface ActionContext {
    /** Épico ativo: concluído e arquivado não aceitam mudança estrutural. */
    epicActive: boolean
    /** Todas as tarefas do épico terminaram: já pode concluir. */
    epicComplete?: boolean
    /** `editing`: rascunho aberto, só mudanças que cabem nele; `locked`: envio em andamento; `sample`: amostra sem ações. */
    mode?: "live" | "editing" | "locked" | "sample"
}

const DRAFTABLE: ReadonlySet<GraphActionId> = new Set(["add-dependency", "create-dependent", "link-existing"])
const VIEW_ONLY: ReadonlySet<GraphActionId> = new Set(["focus-chain", "view-dependencies"])

/** Ações do nó na situação atual da tela. A tarefa que só existe no rascunho não tem mesa, página nem histórico. */
export function contextActions(node: GraphNodeDto, context: ActionContext): GraphAction[] {
    const { mode = "live" } = context
    const unsaved = !node.task && !node.issue && node.kind === "delivery"
    if (mode === "live" && !unsaved) return nodeActions(node, context)
    return nodeActions(node, context)
        .filter((item) => VIEW_ONLY.has(item.id) || (mode === "editing" && DRAFTABLE.has(item.id)) || (mode !== "sample" && !unsaved && item.group === "open"))
        .map((item) => (item.group === "primary" ? { ...item, group: "view" } : item))
}

/** Ação principal do cartão. A raiz nunca abre mesa; a externa leva para onde ela vive. */
export function primaryAction(node: GraphNodeDto): GraphAction | null {
    if (node.kind === "epic") return null
    if (node.kind === "external") return node.epic ? action("open-epic", "primary") : node.task ? action("open-task", "primary") : node.issue ? action("open-issue", "primary") : null
    return action(deliveryStateOf(node).action, "primary")
}

export function nodeActions(node: GraphNodeDto, { epicActive, epicComplete = false }: ActionContext): GraphAction[] {
    const primary = primaryAction(node)
    const list: GraphAction[] = primary ? [primary] : []
    const add = (id: GraphActionId, group: GraphActionGroup) => {
        if (!list.some((item) => item.id === id)) list.push(action(id, group))
    }
    if (node.workbench && primary?.id !== "follow") add("open-workbench", "open")
    if (node.workbench?.previewUrl) add("open-preview", "open")
    if (node.workbench?.pr) add("open-pr", "open")
    if (node.kind === "delivery" && node.task && !node.workbench && !isFinished(node) && !node.blockers.length) add("refine", "open")
    if (node.task) add("open-task", "open")
    if (node.issue) add("open-issue", "open")
    add("focus-chain", "view")
    if (node.kind !== "epic") add("view-dependencies", "view")
    if (node.kind === "delivery" && node.task) add("edit-details", "view")
    if (node.kind === "epic") {
        if (epicActive) {
            add("create-dependent", "structure")
            add("link-existing", "structure")
        }
        add("edit-epic", "epic")
        add("sync-epic", "epic")
        if (!epicActive) add("reopen-epic", "epic")
        else if (epicComplete) add("conclude-epic", "epic")
        return list
    }
    if (!epicActive) return list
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

const ROOT_LABELS: Partial<Record<GraphActionId, string>> = { "create-dependent": "Criar tarefa no épico", "open-task": "Abrir a página do épico" }

/** Rótulo no nó: na raiz, a tarefa nova só entra no épico, sem bloqueio. */
export const actionLabel = (item: Pick<GraphAction, "id" | "label">, node: Pick<GraphNodeDto, "kind">) => (node.kind === "epic" && ROOT_LABELS[item.id]) || item.label
