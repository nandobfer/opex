import { taskCodeSlug } from "@/features/tasks/route-ref"

/** Vocabulário dos épicos (OPE-272). Módulo PURO (cliente e servidor). */

export const EPIC_AUDIT_ENTITY = "Epico"
/** Raiz das consultas de épicos no cache do cliente. */
export const EPICS_QUERY_KEY = "epics"

/** Evento Pusher (`private-app`) quando um épico muda. Payload: `{ epicId, change }`. */
export const EPIC_UPDATED_EVENT = "epic-updated"
/** Evento Pusher (`private-app`) quando dependências ou provas de entrega mudam. Payload: `{ taskIds }`. */
export const TASK_DEPENDENCIES_UPDATED_EVENT = "task-dependencies-updated"

export type EpicChange = "created" | "updated" | "children" | "concluded" | "reopened" | "archived" | "sync" | "operation"

/** Limites do GitHub, conferidos antes de gravar. */
export const EPIC_MAX_CHILDREN = 100
export const TASK_MAX_BLOCKERS = 50

export const EPIC_NAME_MAX = 200
export const EPIC_COLUMN_NAME_MAX = 40
export const EXCEPTION_REASON_MIN = 5
export const EXCEPTION_REASON_MAX = 500

export const DEFAULT_EPIC_ICON = "target" as const

export const EPIC_NEW_PATH = "/tarefas/epicos/novo"
export const epicConvertPath = (taskId: string) => `/tarefas/epicos/converter/${taskId}`

/** Tarefas já na visualização Épicos. */
export const EPIC_GALLERY_PATH = "/tarefas?visao=epicos"

/** Grafo do épico pelo código, com a tarefa selecionada e a aba do painel quando informadas. */
export function epicGraphPath(epic: { code: string }, focus: { task?: string | null; tab?: string | null } = {}): string {
    const query = new URLSearchParams()
    if (focus.task) query.set("tarefa", focus.task.toLowerCase())
    if (focus.tab) query.set("aba", focus.tab)
    const text = query.toString()
    return `/tarefas/epicos/${taskCodeSlug(epic.code)}${text ? `?${text}` : ""}`
}

export const EPIC_ERROR = {
    rootNotExecutable: "EPIC_ROOT_NOT_EXECUTABLE",
    taskBlocked: "TASK_BLOCKED",
    rootColumn: "EPIC_ROOT_COLUMN",
    rootHasChildren: "EPIC_HAS_CHILDREN",
    notFound: "EPIC_NOT_FOUND",
    notActive: "EPIC_NOT_ACTIVE",
    childInvalid: "EPIC_CHILD_INVALID",
    childOtherEpic: "EPIC_CHILD_OTHER_EPIC",
    tooManyChildren: "EPIC_TOO_MANY_CHILDREN",
    dependencyInvalid: "DEPENDENCY_INVALID",
    dependencyNotFound: "DEPENDENCY_NOT_FOUND",
    locked: "EPIC_LOCKED",
    auditFailed: "EPIC_AUDIT_FAILED",
    structureChanged: "EPIC_STRUCTURE_CHANGED",
} as const

export const EPIC_ROOT_NOT_EXECUTABLE_MESSAGE = "A tarefa principal de um épico não abre mesa nem entra na fila: inicie as tarefas do épico"

export const EPIC_ROOT_COLUMN_MESSAGE = "A tarefa principal acompanha o épico: conclua, reabra ou arquive pela página do épico"
export const EPIC_ROOT_DELETE_MESSAGE = "O épico ainda tem tarefas: desvincule-as ou arquive o épico antes de excluir a tarefa principal"

/** Situação de uma dependência para o portão de início. */
export const DEPENDENCY_REASONS = {
    no_data: "Entrega ainda não verificada no GitHub",
    check_error: "Não foi possível verificar a entrega no GitHub",
    no_pr: "Nenhum PR mergeado encontrado",
    open_pr: "PR aberto, ainda sem merge",
    wrong_branch: "PR mergeado em outra branch",
    cancelled: "Pré-requisito cancelado: remova, troque ou libere com uma exceção",
    deleted: "Pré-requisito excluído: remova a dependência ou libere com uma exceção",
    no_pr_possible: "Entrega sem PR: libere com uma exceção",
    epic_open: "Épico ainda não concluído",
    epic_unproven: "Épico com entregas sem merge comprovado",
} as const
export type DependencyReason = keyof typeof DEPENDENCY_REASONS

/** Por que a tarefa não pode começar (recusa do servidor e botões da mesa). */
export const blockedMessage = (blocks: readonly { label: string; message: string }[]) => `Tarefa bloqueada por ${blocks.map((block) => `${block.label} (${block.message.charAt(0).toLowerCase()}${block.message.slice(1)})`).join("; ")}`

export type RelationSyncState = "synced" | "pending" | "stale" | "divergent" | "error" | "none"

export const SYNC_STATE_LABELS: Record<RelationSyncState, string> = {
    synced: "Sincronizado",
    pending: "Envio pendente",
    stale: "Desatualizado",
    divergent: "Divergente",
    error: "Erro no envio",
    none: "Sem issue",
}

/** Sem comparar com o GitHub há mais que isso, o épico aparece como desatualizado. */
export const EPIC_SYNC_STALE_MS = 30 * 60_000
