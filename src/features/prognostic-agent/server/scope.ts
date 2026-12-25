import { listAssociations } from "@/features/observability/server/associations"
import { listObservedProjects, type ObservedProject } from "@/features/observability/server/registry"
import { ReleaseHistory } from "@/features/observability/server/releases"
import type { AssociationDto } from "@/features/observability/types"
import type { ColumnIcon } from "@/features/tasks/board"
import { DomainError } from "@/lib/api/route"
import { dbConnect } from "@/lib/db"
import { DevTask } from "@/lib/db/models/DevTask"
import { Epic, TaskDependency } from "@/lib/db/models/Epic"
import { OperationLink } from "@/lib/db/models/Observability"
import { PrognosticProposal } from "@/lib/db/models/Prognostic"
import { DAY_MS, HOUR_MS, WINDOW_PERIOD_DAYS, type WindowPeriod } from "../constants"
import { lineageOf, rootIn, type Lineage } from "../logic/lineage"
import type { DeliveryScopeDto, EpicRefDto, LinkCandidateDto } from "../types"

/** O que uma análise pode olhar: entregas publicadas do épico, projetos observados, versões e período. */

export interface AnalysisWindow {
    from: number
    to: number
    /** Início do período anterior, de mesmo tamanho. */
    previousFrom: number
}

const floorHour = (at: number) => Math.floor(at / HOUR_MS) * HOUR_MS

/** Período fixado no disparo: começa em hora cheia e nunca passa de agora. */
export function resolveAnalysisWindow(input: { period?: WindowPeriod; from?: string; to?: string }, now: number): AnalysisWindow {
    const to = input.to ? Math.min(now, Date.parse(input.to)) : now
    const from = input.from ? floorHour(Date.parse(input.from)) : floorHour(now) - WINDOW_PERIOD_DAYS[input.period ?? "7d"] * DAY_MS
    if (to - from < DAY_MS) throw new DomainError(400, "O período precisa ter ao menos 24 horas já passadas", "INVALID_RANGE")
    return { from, to, previousFrom: floorHour(from - (to - from)) }
}

export async function loadEpicRef(epicId: string): Promise<EpicRefDto> {
    const [epic, root] = await Promise.all([Epic.findOne({ taskId: epicId }).lean(), DevTask.findById(epicId).select({ code: 1, title: 1 }).lean()])
    if (!epic || !root) throw new DomainError(404, "Épico não encontrado", "EPIC_NOT_FOUND")
    return { id: epicId, code: root.code, title: root.title, color: epic.color, icon: epic.icon as ColumnIcon, status: epic.status }
}

export async function epicRefs(ids: readonly string[]): Promise<Map<string, EpicRefDto>> {
    const wanted = [...new Set(ids)]
    if (wanted.length === 0) return new Map()
    const [epics, roots] = await Promise.all([Epic.find({ taskId: { $in: wanted } }).lean(), DevTask.find({ _id: { $in: wanted } }).select({ code: 1, title: 1 }).lean()])
    const tasks = new Map(roots.map((root) => [String(root._id), root]))
    return new Map(
        epics.flatMap((epic) => {
            const root = tasks.get(epic.taskId)
            return root ? [[epic.taskId, { id: epic.taskId, code: root.code, title: root.title, color: epic.color, icon: epic.icon as ColumnIcon, status: epic.status }] as const] : []
        }),
    )
}

export interface EpicScope {
    deliveries: DeliveryScopeDto[]
    projects: Map<string, { project: ObservedProject; history: ReleaseHistory }>
    observed: number
}

/** Trechos contínuos das versões que contêm a entrega: trocar de versão sem tirar a entrega não abre outro trecho. */
function exposureOf(spans: ReleaseHistory["spans"], ids: ReadonlySet<string>): DeliveryScopeDto["exposure"] {
    const stretches: { from: number; to: number }[] = []
    for (const { id, startAt, endAt } of spans) {
        if (!ids.has(id)) continue
        const last = stretches.at(-1)
        if (last && startAt <= last.to) last.to = Math.max(last.to, endAt)
        else stretches.push({ from: startAt, to: endAt })
    }
    return stretches.map(({ from, to }) => ({ from: new Date(from).toISOString(), to: new Date(to).toISOString() }))
}

function describeDelivery(task: { id: string; code: string; title: string; order: number }, projects: EpicScope["projects"], window: Pick<AnalysisWindow, "to"> | null): DeliveryScopeDto {
    const base = { taskId: task.id, code: task.code, title: task.title, order: task.order }
    for (const { project, history } of projects.values()) {
        const { ids, startedAt } = history.releasesOf(task.id)
        if (ids.length === 0) continue
        const starts = [...startedAt.values()].sort()
        const brought = history
            .changes(0, Number.MAX_SAFE_INTEGER)
            .filter(({ added }) => added.some(({ taskId }) => taskId === task.id))
            .map(({ at }) => at)
            .sort()
        const publishedAt = starts[0]
        const late = window !== null && Date.parse(publishedAt) >= window.to
        return {
            ...base,
            publishedAt,
            lastPublishedAt: brought.at(-1) ?? publishedAt,
            releases: ids.map((id) => ({ id, label: history.label(id) ?? id })),
            exposure: exposureOf(history.spans, new Set(ids)),
            project: { id: project.id, name: project.name },
            selectable: !late,
            reason: late ? "Entrou em produção depois do período escolhido." : null,
        }
    }
    const reason = projects.size === 0 ? "Nenhum projeto da Observabilidade tem versões registradas." : "Ainda não há registro desta entrega em produção."
    return { ...base, publishedAt: null, lastPublishedAt: null, releases: [], exposure: [], project: null, selectable: false, reason }
}

/** Entregas do épico com a publicação de cada uma. */
export async function loadEpicScope(epicId: string, window: Pick<AnalysisWindow, "to"> | null, now = Date.now()): Promise<EpicScope> {
    await dbConnect()
    const [tasks, observed] = await Promise.all([DevTask.find({ epicId, kind: { $ne: "epic" } }).select({ code: 1, title: 1, epicOrder: 1 }).sort({ epicOrder: 1, _id: 1 }).lean(), listObservedProjects()])
    const loaded = await Promise.all(observed.map(async (project) => ({ project, history: await ReleaseHistory.load(project, "production", now) })))
    const projects = new Map(loaded.filter(({ history }) => history.spans.length > 0).map((item) => [item.project.id, item]))
    const deliveries = tasks.map((task) => describeDelivery({ id: String(task._id), code: task.code, title: task.title, order: task.epicOrder }, projects, window))
    return { deliveries, projects, observed: observed.length }
}

/** Entrega → todas as que dependem dela dentro do épico, inclusive indiretamente. */
export async function loadDependents(taskIds: readonly string[]): Promise<Record<string, string[]>> {
    const links = await TaskDependency.find({ taskId: { $in: taskIds }, blockerTaskId: { $in: taskIds }, parked: null }).select({ taskId: 1, blockerTaskId: 1 }).lean()
    const direct = new Map<string, string[]>()
    for (const { taskId, blockerTaskId } of links) if (blockerTaskId) direct.set(blockerTaskId, [...(direct.get(blockerTaskId) ?? []), taskId])
    const reach = (start: string) => {
        const found = new Set<string>()
        const pending = [...(direct.get(start) ?? [])]
        for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
            if (next === start || found.has(next)) continue
            found.add(next)
            pending.push(...(direct.get(next) ?? []))
        }
        return [...found]
    }
    return Object.fromEntries(taskIds.map((id) => [id, reach(id)]))
}

/** Tarefas nascidas de propostas, com a entrega que cada análise investigou. */
export async function loadLineage(): Promise<Lineage> {
    const accepted = await PrognosticProposal.find({ createdTaskId: { $type: "string" }, status: "accepted" }).select({ createdTaskId: 1, taskId: 1, origin: 1 }).lean()
    return lineageOf(accepted.map(({ createdTaskId, taskId, origin }) => ({ taskId: createdTaskId as string, originId: origin?.taskId ?? taskId ?? null })))
}

/** Operações confirmadas em mais de uma linhagem de entregas, de qualquer épico. */
async function sharedOperations(projectId: string, operations: readonly string[], lineage: Lineage): Promise<Set<string>> {
    const links = await OperationLink.find({ project: projectId, operation: { $in: operations }, state: "confirmed" }).select({ operation: 1, taskId: 1 }).lean<{ operation: string; taskId: string }[]>()
    const owners = new Map<string, Set<string>>()
    for (const { operation, taskId } of links) owners.set(operation, (owners.get(operation) ?? new Set()).add(rootIn(lineage, taskId)))
    return new Set([...owners].filter(([, tasks]) => tasks.size > 1).map(([operation]) => operation))
}

/** Vínculos das entregas: confirmados, recusados e hipóteses ainda sem decisão. */
export async function loadLinks(scope: Pick<EpicScope, "projects">, deliveries: readonly DeliveryScopeDto[], lineage?: Lineage): Promise<LinkCandidateDto[]> {
    const known = lineage ?? (await loadLineage())
    const found = await Promise.all(
        [...scope.projects.values()].map(async ({ project, history }) => {
            const tasks = deliveries.filter((delivery) => delivery.project?.id === project.id).map(({ taskId }) => taskId)
            if (tasks.length === 0) return []
            const { items } = await listAssociations(project, "production", history, { tasks })
            const shared = await sharedOperations(project.id, [...new Set(items.map(({ operation }) => operation))], known)
            return items.map((item: AssociationDto): LinkCandidateDto => ({ ...item, projectId: project.id, shared: shared.has(item.operation) }))
        }),
    )
    return found.flat()
}

export interface OperationRef {
    operation: string
    label: string
}

export interface OperationOwnership {
    /** Confirmadas só para a entrega: são as únicas que sustentam uma conclusão sobre ela. */
    exclusive: Map<string, OperationRef[]>
    /** Confirmadas também em outra entrega. */
    shared: Map<string, string[]>
    /** Correções cujas operações são medidas na entrega que as originou. */
    inherited: Map<string, number>
    /** Por projeto, o que fica no épico: compartilhadas e hipóteses. */
    epic: Map<string, OperationRef[]>
}

/** Quem mede cada operação da linhagem: a entrega original, se também a confirma; senão, a primeira correção. */
function ownersOf(links: readonly LinkCandidateDto[], lineage: Lineage): Map<string, string> {
    const owners = new Map<string, string>()
    for (const { state, shared, projectId, operation, task } of links) {
        if (state !== "confirmed" || shared) continue
        const key = `${projectId}|${operation}`
        if (!owners.has(key) || !lineage.has(task.id)) owners.set(key, task.id)
    }
    return owners
}

export function splitOwnership(links: readonly LinkCandidateDto[], lineage: Lineage = new Map()): OperationOwnership {
    const owners = ownersOf(links, lineage)
    const inherited = new Map<string, number>()
    const exclusive = new Map<string, OperationRef[]>()
    const shared = new Map<string, string[]>()
    const epic = new Map<string, Map<string, OperationRef>>()
    for (const { state, shared: isShared, projectId, operation, label, task } of links) {
        if (state === "rejected") continue
        if (state === "confirmed" && !isShared) {
            if (owners.get(`${projectId}|${operation}`) === task.id) exclusive.set(task.id, [...(exclusive.get(task.id) ?? []), { operation, label }])
            else inherited.set(task.id, (inherited.get(task.id) ?? 0) + 1)
            continue
        }
        if (state === "confirmed") shared.set(task.id, [...(shared.get(task.id) ?? []), operation])
        // Já medida na entrega dona: a hipótese de outra entrega não a repete no épico.
        if (owners.has(`${projectId}|${operation}`)) continue
        const operations = epic.get(projectId) ?? new Map<string, OperationRef>()
        epic.set(projectId, operations.set(operation, { operation, label }))
    }
    return { exclusive, shared, inherited, epic: new Map([...epic].map(([projectId, operations]) => [projectId, [...operations.values()]])) }
}
