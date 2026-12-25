import { DomainError } from "@/lib/api/route"
import { AcaoAuditoria, dbConnect, recordAudit } from "@/lib/db"
import { AgenticWorkbench } from "@/lib/db/models/Agentic"
import { DevTask } from "@/lib/db/models/DevTask"
import { Epic, TaskRelationSync, type IEpic, type ITaskRelationSync } from "@/lib/db/models/Epic"
import { Project } from "@/lib/db/models/Project"
import { PrognosticProposal } from "@/lib/db/models/Prognostic"
import { getLocalUser } from "@/lib/local-user"
import { logger } from "@/lib/logger"
import { DEFAULT_COLUMN_COLOR, normalizeColor } from "@/lib/colors"
import type { ColumnIcon } from "@/features/tasks/board"
import { assertColumnUnused, createColumn, deleteColumn, getBoard, updateColumn } from "@/features/tasks/server/columns"
import { moveTask, setTaskArchived, updateTask } from "@/features/tasks/server/service"
import { pushTaskToIssue } from "@/features/github/server/task-sync"
import { EPIC_AUDIT_ENTITY, EPIC_ERROR, EPIC_SYNC_STALE_MS, type RelationSyncState } from "../constants"
import { developmentState } from "../development-state"
import { blockedByRelationKey, subIssueRelationKey, taskKey } from "../keys"
import { countsInProgress, epicProgress, isAvailable, type EpicChildState } from "../progress"
import type { CloseEpicInput, UpdateEpicInput } from "../schemas"
import type { DependencyStateDto, EpicChildDto, EpicDetailDto, EpicDivergenceDto, EpicListDto, EpicSummaryDto, TaskBlockDto } from "../types"
import type { MonitorState } from "@/features/prognostic-agent/monitor/constants"
import { monitorStates } from "@/features/prognostic-agent/monitor/server/states"
import { observedProjectOf } from "@/features/observability/server/registry"
import { loadEpic, type EpicRoot } from "./children"
import { closingFields, reopeningFields } from "../execution/cycles"
import { cyclesOf, toExecutionSummary } from "../execution/eligibility"
import { publishEpicUpdated } from "./events"
import { withLinksLock } from "./lock"
import { dependencyStatesFor, toTaskRef } from "./gate"
import { relationState, worstState } from "./relation-sync"
import type { EpicCommandSource } from "../execution/constants"
import { loadNodeStates, type LeanTask, type NodeState } from "./states"

/** Épicos: leitura (lista, detalhe e progresso) e ciclo de vida (editar, concluir, reabrir e arquivar). */

interface LeanWorkbench {
    _id: unknown
    taskId: string
    stage: string
    runState: string
}

export interface EpicData {
    epic: IEpic
    root: LeanTask
    children: LeanTask[]
}

export interface EpicContext {
    states: Map<string, NodeState>
    dependencies: Map<string, DependencyStateDto[]>
    relations: Map<string, ITaskRelationSync>
    /** Relações divergentes de cada épico. */
    divergent: Map<string, ITaskRelationSync[]>
    workbenches: Map<string, LeanWorkbench>
    /** Filhas criadas a partir de uma proposta do Agente Prognóstico. */
    fromAnalysis: Set<string>
    /** Acompanhamento contínuo de cada épico; ausente = desativado. */
    monitoring: Map<string, MonitorState>
}

export async function loadContext(items: readonly EpicData[]): Promise<EpicContext> {
    const children = items.flatMap((item) => item.children)
    const childIds = children.map((task) => String(task._id))
    const rootKeys = items.map((item) => taskKey(String(item.root._id)))
    const [states, dependencies, relations, workbenches, proposals, monitoring] = await Promise.all([
        loadNodeStates([...rootKeys, ...childIds.map(taskKey)]),
        dependencyStatesFor(childIds),
        TaskRelationSync.find({ $or: [{ targetKey: { $in: rootKeys } }, { taskId: { $in: childIds } }] }).lean(),
        childIds.length ? AgenticWorkbench.find({ taskId: { $in: childIds }, stage: { $ne: "done" } }).select({ taskId: 1, stage: 1, runState: 1 }).lean() : [],
        childIds.length ? PrognosticProposal.find({ createdTaskId: { $in: childIds } }).select({ createdTaskId: 1 }).lean<{ createdTaskId?: string | null }[]>() : [],
        monitorStates(items.map((item) => String(item.root._id))),
    ])
    const epicOf = new Map(children.map((task) => [String(task._id), task.epicId!]))
    const divergent = new Map<string, ITaskRelationSync[]>()
    for (const relation of relations as ITaskRelationSync[]) {
        if (relation.status !== "divergent") continue
        const epicId = relation.kind === "sub_issue" ? relation.targetKey.slice("task:".length) : epicOf.get(relation.taskId)
        if (epicId) divergent.set(epicId, [...(divergent.get(epicId) ?? []), relation])
    }
    return {
        states,
        dependencies,
        relations: new Map((relations as ITaskRelationSync[]).map((item) => [item.key, item])),
        divergent,
        workbenches: new Map((workbenches as unknown as LeanWorkbench[]).map((doc) => [doc.taskId, doc])),
        fromAnalysis: new Set(proposals.flatMap(({ createdTaskId }) => createdTaskId ?? [])),
        monitoring,
    }
}

const pendingBlocks = (dependencies: readonly DependencyStateDto[] | undefined): TaskBlockDto[] => (dependencies ?? []).filter((item) => !item.satisfied).map((item) => ({ label: item.label, message: item.message ?? "" }))

function childState(task: LeanTask, context: EpicContext): EpicChildState {
    const id = String(task._id)
    const state = context.states.get(taskKey(id))
    return {
        concluded: state?.concluded ?? false,
        delivered: state?.proof.delivered ?? false,
        archived: task.archived === true,
        cancelled: state?.cancelled ?? false,
        blocked: pendingBlocks(context.dependencies.get(id)).length > 0,
        active: context.workbenches.has(id),
    }
}

/** Pior situação dos vínculos de uma filha com o GitHub (a filiação e os bloqueios dela). */
export function childSync(task: LeanTask, epicId: string, context: EpicContext): { sync: RelationSyncState; syncError: string | null } {
    const id = String(task._id)
    const hasIssue = Boolean(context.states.get(taskKey(id))?.issue)
    const membership = context.relations.get(subIssueRelationKey(id, epicId))
    const entries: { doc: ITaskRelationSync | undefined; state: RelationSyncState }[] = [{ doc: membership, state: relationState(membership, hasIssue && Boolean(context.states.get(taskKey(epicId))?.issue)) }]
    for (const dependency of context.dependencies.get(id) ?? []) {
        const doc = context.relations.get(blockedByRelationKey(id, dependency.blockerKey))
        if (doc) entries.push({ doc, state: relationState(doc, hasIssue) })
    }
    return { sync: worstState(entries.map((entry) => entry.state)), syncError: entries.find((entry) => entry.doc?.error)?.doc?.error ?? null }
}

function rootDivergence({ epic, root }: Pick<EpicData, "epic" | "root">, issue: NodeState["issue"] | undefined): EpicDivergenceDto | null {
    if (!issue) return null
    const done = Boolean(epic.concludedAt)
    if ((issue.state === "closed") === done) return null
    if (epic.status === "archived") return null
    return done
        ? { key: "root_state", kind: "root_state", label: root.code, message: "A issue do épico está aberta no GitHub, mas o épico está concluído", divergence: "reopened_on_github" }
        : { key: "root_state", kind: "root_state", label: root.code, message: "A issue do épico foi fechada no GitHub, mas o épico continua ativo", divergence: "closed_on_github" }
}

export const epicRefOf = (epic: IEpic, root: Pick<LeanTask, "_id" | "code" | "title">) => ({
    id: String(root._id),
    code: root.code,
    title: root.title,
    color: normalizeColor(epic.color) ?? DEFAULT_COLUMN_COLOR,
    icon: epic.icon as ColumnIcon,
    status: epic.status,
})

export function toSummary(item: EpicData, context: EpicContext): EpicSummaryDto {
    const id = String(item.root._id)
    const issue = context.states.get(taskKey(id))?.issue
    const children = item.children.map((child) => ({ ...childState(child, context), fromAnalysis: context.fromAnalysis.has(String(child._id)) }))
    const checkedAt = item.epic.checkedAt ? new Date(item.epic.checkedAt) : null
    const states: RelationSyncState[] = item.children.map((child) => childSync(child, id, context).sync)
    if (issue) {
        states.push("synced")
        if (context.divergent.has(id) || rootDivergence(item, issue)) states.push("divergent")
        if (item.epic.status === "active" && item.children.length && (!checkedAt || Date.now() - checkedAt.getTime() > EPIC_SYNC_STALE_MS)) states.push("stale")
    }
    return {
        ...epicRefOf(item.epic, item.root),
        columnKey: item.epic.columnKey,
        columnName: item.epic.columnName,
        projectId: item.root.projectId,
        progress: epicProgress(children),
        development: developmentState({
            status: item.epic.status,
            cycle: cyclesOf(item.epic).at(-1)!.number,
            children: children.filter(countsInProgress).map(({ delivered, active, concluded, fromAnalysis }) => ({ delivered, started: active || concluded, fromAnalysis })),
        }),
        monitoring: context.monitoring.get(id) ?? "disabled",
        sync: worstState(states),
        checkedAt: checkedAt?.toISOString() ?? null,
        concludedAt: item.epic.concludedAt ? new Date(item.epic.concludedAt).toISOString() : null,
        execution: toExecutionSummary(item.epic),
    }
}

async function childrenByEpic(epicIds: readonly string[]): Promise<Map<string, LeanTask[]>> {
    const children = epicIds.length ? ((await DevTask.find({ epicId: { $in: [...epicIds] } }).sort({ epicOrder: 1 }).lean()) as LeanTask[]) : []
    return Map.groupBy(children, (task) => task.epicId!)
}

/** Todos os épicos com a tarefa principal e as filhas. */
export async function loadAllEpics(): Promise<EpicData[]> {
    await dbConnect()
    const epics = (await Epic.find({}).sort({ createdAt: 1 }).lean()) as IEpic[]
    const ids = epics.map((epic) => epic.taskId)
    const [roots, children] = await Promise.all([ids.length ? DevTask.find({ _id: { $in: ids } }).lean() : [], childrenByEpic(ids)])
    const rootById = new Map((roots as LeanTask[]).map((root) => [String(root._id), root]))
    return epics.flatMap((epic): EpicData[] => {
        const root = rootById.get(epic.taskId)
        return root ? [{ epic, root, children: children.get(epic.taskId) ?? [] }] : []
    })
}

/** Um épico com a tarefa principal e as filhas (404 se não existir). */
export async function loadEpicData(epicId: string): Promise<EpicData> {
    const { epic, root } = await loadEpic(epicId)
    return { epic, root: root as LeanTask, children: (await childrenByEpic([epicId])).get(epicId) ?? [] }
}

/** Todos os épicos com o progresso e os bloqueios das filhas (uma leitura para o quadro inteiro). */
export async function listEpics(): Promise<EpicListDto> {
    const items = await loadAllEpics()
    const context = await loadContext(items)
    const blocks: Record<string, TaskBlockDto[]> = {}
    for (const [taskId, dependencies] of context.dependencies) {
        const pending = pendingBlocks(dependencies)
        if (pending.length) blocks[taskId] = pending
    }
    const available = items
        .filter((item) => item.epic.status === "active")
        .flatMap((item) => item.children.filter((child) => isAvailable(childState(child, context))).map((child) => String(child._id)))
    return { epics: items.map((item) => toSummary(item, context)), blocks, available, fetchedAt: new Date().toISOString() }
}

const divergenceMessage = (relation: ITaskRelationSync) =>
    relation.divergence === "missing_on_github"
        ? relation.kind === "sub_issue"
            ? "Deixou de ser sub-issue do épico no GitHub"
            : `O bloqueio por ${relation.targetLabel || relation.targetKey} foi removido no GitHub`
        : relation.kind === "sub_issue"
          ? "É sub-issue do épico no GitHub, mas não está no épico do Opex"
          : `É bloqueada por ${relation.targetLabel || relation.targetKey} no GitHub, mas não no Opex`

/** O que está diferente entre o Opex e o GitHub neste épico. */
export function epicDivergences(item: EpicData, context: EpicContext): EpicDivergenceDto[] {
    const epicId = String(item.root._id)
    const codes = new Map(item.children.map((child) => [String(child._id), child.code]))
    const own = rootDivergence(item, context.states.get(taskKey(epicId))?.issue)
    return [
        ...(own ? [own] : []),
        ...(context.divergent.get(epicId) ?? []).map(
            (relation): EpicDivergenceDto => ({ key: relation.key, kind: relation.kind, label: codes.get(relation.taskId) ?? (relation.issue ? `${relation.issue.repo}#${relation.issue.number}` : relation.taskId), message: divergenceMessage(relation), divergence: relation.divergence ?? "missing_on_github" }),
        ),
    ]
}

export async function getEpic(epicId: string): Promise<EpicDetailDto> {
    const item = await loadEpicData(epicId)
    const { epic, children } = item
    const context = await loadContext([item])
    const projects = new Map((await Project.find({ _id: { $in: [...new Set(children.map((child) => child.projectId))] } }).select({ name: 1 }).lean()).map((project) => [String(project._id), project.name]))
    const issue = context.states.get(taskKey(epicId))?.issue ?? null
    return {
        ...toSummary(item, context),
        children: children.map((task): EpicChildDto => {
            const id = String(task._id)
            const state = context.states.get(taskKey(id))
            const flags = childState(task, context)
            const workbench = context.workbenches.get(id)
            return {
                task: toTaskRef(task),
                order: task.epicOrder ?? 0,
                projectName: projects.get(task.projectId) ?? null,
                taskType: task.taskType ?? null,
                priority: task.priority,
                issue: state?.issue ? { repo: state.issue.repo, number: state.issue.number, url: state.issue.url, state: state.issue.state } : null,
                concluded: flags.concluded,
                cancelled: flags.cancelled,
                counted: countsInProgress(flags),
                delivered: flags.delivered,
                pr: state?.proof.pr ?? null,
                workbench: workbench ? { id: String(workbench._id), stage: workbench.stage, running: workbench.runState === "running" } : null,
                blocked: flags.blocked,
                blockers: pendingBlocks(context.dependencies.get(id)),
                reopenedAfterDelivery: flags.delivered && !flags.concluded,
                ...childSync(task, epicId, context),
            }
        }),
        divergences: epicDivergences(item, context),
        checkError: epic.checkError,
        issue: issue ? { repo: issue.repo, number: issue.number, url: issue.url, state: issue.state } : null,
        archivedAt: epic.archivedAt ? new Date(epic.archivedAt).toISOString() : null,
        observedProject: await observedProjectOf(issue?.repo),
    }
}

const audit = (root: Pick<LeanTask, "_id" | "code">, actorId: string, antes: Record<string, unknown>, depois: Record<string, unknown>) =>
    recordAudit({ userId: actorId, entidade: EPIC_AUDIT_ENTITY, entidadeId: String(root._id), acao: AcaoAuditoria.ATUALIZAR, antes: { codigo: root.code, ...antes }, depois: { codigo: root.code, ...depois } })

export async function updateEpic(epicId: string, input: UpdateEpicInput, actorId: string): Promise<EpicDetailDto> {
    const { epic, root } = await loadEpic(epicId)
    const { title, description, priority, ...appearance } = input
    if (title !== undefined || description !== undefined || priority !== undefined) await updateTask(epicId, { title, description, priority }, actorId)
    if (Object.values(appearance).some((value) => value !== undefined)) {
        const next = { color: appearance.color ?? epic.color, icon: appearance.icon ?? epic.icon, columnName: appearance.columnName ?? epic.columnName }
        const column = epic.columnKey ? (await getBoard()).columns.find((item) => item.key === epic.columnKey) : undefined
        // A coluna e o épico têm a mesma identidade: editar a coluna já atualiza o épico.
        if (column) await updateColumn(column.key, { name: next.columnName, color: normalizeColor(next.color) ?? DEFAULT_COLUMN_COLOR, icon: next.icon as ColumnIcon, description: column.description ?? "", wipLimit: column.wipLimit }, actorId)
        else await Epic.updateOne({ taskId: epicId }, { $set: next })
        await audit(root, actorId, { cor: epic.color, icone: epic.icon, coluna: epic.columnName }, { cor: next.color, icone: next.icon, coluna: next.columnName })
    }
    await publishEpicUpdated(epicId, "updated")
    return getEpic(epicId)
}

/** Cria a coluna do épico (ou reaproveita a que ainda existe) e devolve a chave. */
export async function ensureEpicColumn(epic: Pick<IEpic, "columnKey" | "columnName" | "color" | "icon">, actorId: string): Promise<string> {
    if (epic.columnKey && (await getBoard()).columns.some((column) => column.key === epic.columnKey)) return epic.columnKey
    const column = await createColumn({ name: epic.columnName, color: normalizeColor(epic.color) ?? DEFAULT_COLUMN_COLOR, icon: epic.icon as ColumnIcon, description: "", wipLimit: null }, actorId)
    return column.key
}

/** Tira a tarefa principal e os cards restantes da coluna do épico e a remove. Se não der, a principal volta para ela. */
async function detachColumn({ root }: EpicRoot, key: string, destination: string, actorId: string, remainingTo: string | null): Promise<void> {
    const id = String(root._id)
    if (remainingTo) for (const task of await DevTask.find({ columnId: key, _id: { $ne: root._id } }).sort({ order: 1 }).select({ _id: 1 }).lean()) await moveTask(String(task._id), { targetColumn: remainingTo }, actorId)
    await moveTask(id, { targetColumn: destination }, actorId, { epic: true })
    await Epic.updateOne({ taskId: id }, { $set: { columnKey: null } })
    try {
        await deleteColumn(key, actorId)
    } catch (error) {
        if (error instanceof DomainError && error.code === "COLUMN_NOT_FOUND") return
        // Um card entrou na coluna no meio do caminho: ela continua sendo do épico.
        await Epic.updateOne({ taskId: id }, { $set: { columnKey: key } })
        await moveTask(id, { targetColumn: key }, actorId, { epic: true })
        throw error
    }
}

/** Confere tudo o que pode recusar a remoção da coluna, antes de mudar qualquer coisa. */
async function planClose({ epic, root }: EpicRoot, input: CloseEpicInput, fallback: string | null): Promise<{ destination: string | null; remainingTo: string | null }> {
    const board = await getBoard()
    const valid = (key: string | null | undefined): key is string => Boolean(key) && board.columns.some((column) => column.key === key)
    const rootTarget = valid(fallback) && fallback !== epic.columnKey ? fallback : null
    if (!input.removeColumn || !epic.columnKey) return { destination: rootTarget, remainingTo: null }
    const column = board.columns.find((item) => item.key === epic.columnKey)
    if (column) await assertColumnUnused(column.key, column.name)
    const remaining = await DevTask.countDocuments({ columnId: epic.columnKey, _id: { $ne: root._id } })
    const target = input.moveRemainingTo && input.moveRemainingTo !== epic.columnKey && valid(input.moveRemainingTo) ? input.moveRemainingTo : null
    if (remaining && !target) throw new DomainError(400, `Escolha para onde vão ${remaining === 1 ? "a tarefa que ainda está" : `as ${remaining} tarefas que ainda estão`} na coluna do épico`, "EPIC_COLUMN_DESTINATION")
    const destination = rootTarget ?? target
    if (!destination) throw new DomainError(400, "O projeto do épico não tem coluna de conclusão: escolha para onde vai a tarefa principal", "EPIC_COLUMN_DESTINATION")
    return { destination, remainingTo: target }
}

/** Devolve se a coluna do épico foi mesmo removida. */
async function closeColumn(loaded: EpicRoot, input: CloseEpicInput, plan: Awaited<ReturnType<typeof planClose>>, actorId: string): Promise<boolean> {
    if (input.removeColumn && loaded.epic.columnKey) {
        await detachColumn(loaded, loaded.epic.columnKey, plan.destination!, actorId, plan.remainingTo)
        return true
    }
    if (plan.destination) await moveTask(String(loaded.root._id), { targetColumn: plan.destination }, actorId, { epic: true })
    return false
}

/** Confere se dá para concluir e devolve as entregas comprovadas, que ficam no ciclo encerrado. */
async function assertConcludable(epicId: string): Promise<string[]> {
    const { status, progress, children } = await getEpic(epicId)
    if (status !== "active") throw new DomainError(409, "O épico não está ativo", EPIC_ERROR.notActive)
    if (!progress.total) throw new DomainError(409, "O épico não tem tarefas para concluir", "EPIC_EMPTY")
    if (!progress.complete) throw new DomainError(409, `Ainda ${progress.total - progress.concluded === 1 ? "falta 1 tarefa" : `faltam ${progress.total - progress.concluded} tarefas`} para concluir o épico`, "EPIC_NOT_COMPLETE")
    return deliveredOf(children)
}

const deliveredOf = (children: readonly EpicChildDto[]) => children.filter((child) => child.delivered).map((child) => child.task.id)

/** O épico já mudou de situação: a falha fica no log, e a rotina também desliga o de um épico arquivado. */
async function stopMonitoring(epicId: string, actorId: string, cancelActive: boolean): Promise<void> {
    try {
        const { disableMonitor } = await import("@/features/prognostic-agent/monitor/server/service")
        await disableMonitor(epicId, { ...getLocalUser(), id: actorId }, { cancelActive })
    } catch (error) {
        logger.warn({ err: error, epicId }, "[epicos] O acompanhamento do épico encerrado não foi desativado")
    }
}

/** Põe o épico ativo de volta na coluna dele (recriada, se já tinha saído). */
async function restoreColumn(epicId: string, actorId: string): Promise<void> {
    const { epic } = await loadEpic(epicId)
    if (epic.status !== "active") return
    const columnKey = await ensureEpicColumn(epic, actorId)
    await Epic.updateOne({ taskId: epicId }, { $set: { columnKey } })
    await moveTask(epicId, { targetColumn: columnKey }, actorId, { epic: true })
}

/**
 * Conclui o épico. O quadro muda primeiro e a situação por último: se a coluna não puder sair, o épico continua ativo e a
 * mesma ação pode ser repetida, retomando do que já foi movido. A situação só muda com as filhas conferidas de novo, na
 * trava da filiação: se entrou uma tarefa pendente no caminho, o épico segue ativo e volta para a coluna dele.
 */
export async function concludeEpic(epicId: string, input: CloseEpicInput, actorId: string): Promise<EpicDetailDto> {
    const loaded = await loadEpic(epicId)
    await assertConcludable(epicId)
    const project = await Project.findById(loaded.root.projectId).lean()
    const plan = await planClose(loaded, input, project?.closedColumnKey ?? null)
    const colunaRemovida = await closeColumn(loaded, input, plan, actorId)
    try {
        await withLinksLock(async () => {
            const delivered = await assertConcludable(epicId)
            const { epic } = await loadEpic(epicId)
            await Epic.updateOne({ taskId: epicId }, { $set: { status: "concluded", concludedAt: new Date(), ...closingFields(epic, delivered, "Épico concluído") } })
        })
    } catch (error) {
        await restoreColumn(epicId, actorId).catch((cause: unknown) => logger.warn({ err: cause, epicId }, "[epicos] O épico não concluído ficou sem a coluna dele"))
        throw error
    }
    await audit(loaded.root, actorId, { situacao: "ativo" }, { situacao: "concluído", colunaRemovida })
    if (input.keepMonitoring === false) await stopMonitoring(epicId, actorId, false)
    await pushTaskToIssue(epicId, { state: "closed" })
    await publishEpicUpdated(epicId, "concluded")
    return getEpic(epicId)
}

/**
 * "Retomar desenvolvimento" de um épico concluído ou arquivado: abre um ciclo novo e recria a coluna, se ela saiu. A execução
 * volta desligada: nenhuma mesa abre sem um novo "Iniciar épico". Vínculos, dependências e provas de entrega ficam.
 */
export async function reopenEpic(epicId: string, actorId: string, reason: string | null = null, source: EpicCommandSource = "tela"): Promise<EpicDetailDto> {
    const { epic, root } = await loadEpic(epicId)
    if (epic.status === "active") throw new DomainError(409, "O épico já está ativo", EPIC_ERROR.notActive)
    const columnKey = await ensureEpicColumn(epic, actorId)
    const cycle = await withLinksLock(async () => {
        const { epic: current } = await loadEpic(epicId)
        if (current.status === "active") throw new DomainError(409, "O épico já está ativo", EPIC_ERROR.notActive)
        const fields = reopeningFields(current, actorId, reason)
        await Epic.updateOne({ taskId: epicId }, { $set: { status: "active", concludedAt: null, archivedAt: null, columnKey, ...fields } })
        return fields.cycles.at(-1)!.number
    })
    if (root.archived) await setTaskArchived(epicId, false, actorId, { epic: true })
    await moveTask(epicId, { targetColumn: columnKey }, actorId, { epic: true })
    await pushTaskToIssue(epicId, { state: "open" })
    await audit(root, actorId, { situacao: epic.status === "concluded" ? "concluído" : "arquivado" }, { situacao: "ativo", ciclo: cycle, ...(reason ? { motivo: reason } : {}), origem: source })
    await publishEpicUpdated(epicId, "reopened")
    return getEpic(epicId)
}

/** Arquiva o épico: a tarefa principal sai das listas e as filhas mantêm o vínculo e a coluna em que estão. */
export async function archiveEpic(epicId: string, input: CloseEpicInput, actorId: string): Promise<EpicDetailDto> {
    const loaded = await loadEpic(epicId)
    if (loaded.epic.status === "archived") throw new DomainError(409, "O épico já está arquivado", EPIC_ERROR.notActive)
    const project = await Project.findById(loaded.root.projectId).lean()
    const plan = await planClose(loaded, input, loaded.epic.concludedAt ? (project?.closedColumnKey ?? null) : (project?.entryColumnKey ?? null))
    // Como na conclusão: a situação muda por último, para a ação poder ser repetida.
    const colunaRemovida = input.removeColumn ? await closeColumn(loaded, input, plan, actorId) : false
    await setTaskArchived(epicId, true, actorId, { epic: true })
    const delivered = deliveredOf((await getEpic(epicId)).children)
    await withLinksLock(async () => {
        const { epic } = await loadEpic(epicId)
        await Epic.updateOne({ taskId: epicId }, { $set: { status: "archived", archivedAt: new Date(), ...closingFields(epic, delivered, "Épico arquivado") } })
    })
    await audit(loaded.root, actorId, { situacao: loaded.epic.status === "concluded" ? "concluído" : "ativo" }, { situacao: "arquivado", colunaRemovida })
    await stopMonitoring(epicId, actorId, true)
    await publishEpicUpdated(epicId, "archived")
    return getEpic(epicId)
}
