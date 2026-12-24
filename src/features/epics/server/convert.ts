import { DomainError } from "@/lib/api/route"
import { dbConnect } from "@/lib/db"
import { AgenticCentral, AgenticWorkbench } from "@/lib/db/models/Agentic"
import { DevTask } from "@/lib/db/models/DevTask"
import { Epic, EpicOperation } from "@/lib/db/models/Epic"
import { Project } from "@/lib/db/models/Project"
import { parseCentralConfig, resolveCentralColumns } from "@/features/agentic/logic"
import { loadAgenticSettings } from "@/features/agentic/server/settings"
import { toGithubDomainError } from "@/features/github/server/errors"
import { pushTaskToIssue } from "@/features/github/server/task-sync"
import { getBoard, updateColumn } from "@/features/tasks/server/columns"
import { moveTask } from "@/features/tasks/server/service"
import { executionOf } from "../execution/eligibility"
import { EPIC_ERROR } from "../constants"
import { issueRefKey, taskKey } from "../keys"
import { countsInProgress } from "../progress"
import type { ConvertEpicInput } from "../schemas"
import { taskIdsByIssue } from "./dependencies"
import { readIssueRelations } from "./github-relations"
import { ensureEpicColumn } from "./service"
import { loadNodeStates, type LeanTask } from "./states"

/**
 * Conversão de uma tarefa existente em épico: só muda a tarefa principal (coluna, identidade e tipo). As filhas são
 * vinculadas depois, item a item, sem sair da coluna em que estão.
 */

/** Por que cada coluna não pode ser a de um épico (`rootId`: a coluna do próprio épico não conta). */
export async function columnConflicts(rootId: string | null = null): Promise<Map<string, string>> {
    const [projects, centrals, epics, { settings }] = await Promise.all([Project.find({}).lean(), AgenticCentral.find({}).lean(), Epic.find({ columnKey: { $ne: null } }).lean(), loadAgenticSettings()])
    const conflicts = new Map<string, string>()
    const add = (key: string | null | undefined, reason: string) => {
        if (key && !conflicts.has(key)) conflicts.set(key, reason)
    }
    for (const epic of epics) if (epic.taskId !== rootId) add(epic.columnKey, "É a coluna de outro épico")
    add(settings.columns.queue, "É a fila padrão do desenvolvimento agêntico")
    for (const central of centrals) add(resolveCentralColumns(settings.columns, parseCentralConfig(central.config).columns).queue, `É a fila de ${central.projectName}`)
    for (const project of projects) {
        add(project.closedColumnKey, `É a coluna de conclusão de ${project.name}`)
        add(project.entryColumnKey, `É a coluna de entrada de ${project.name}`)
    }
    return conflicts
}

/** O que impede uma tarefa de virar épico. */
export async function rootProblems(root: LeanTask): Promise<string[]> {
    const problems: string[] = []
    if (root.kind === "epic") problems.push(`${root.code} já é um épico`)
    if (root.epicId) problems.push(`${root.code} faz parte de outro épico: desvincule-a antes de converter`)
    if (root.archived) problems.push(`${root.code} está arquivada: desarquive-a antes de converter`)
    if (await AgenticWorkbench.exists({ taskId: String(root._id), stage: { $ne: "done" } })) problems.push(`${root.code} tem uma mesa não concluída: conclua ou descarte a mesa antes de converter`)
    return problems
}

/** Épico concluído só com tarefas concluídas: o histórico não pode esconder trabalho aberto. */
async function assertChildrenConcluded(input: ConvertEpicInput): Promise<void> {
    const issues = input.children.flatMap((child) => (child.kind === "issue" ? [{ repo: child.repo, number: child.number }] : []))
    const known = await taskIdsByIssue(issues)
    const states = await loadNodeStates([...input.children.flatMap((child) => (child.kind === "task" ? [taskKey(child.taskId)] : [])), ...[...known.values()].map(taskKey)])
    const open = [...states.values()].filter((state) => !state.concluded && countsInProgress({ concluded: false, delivered: state.proof.delivered, archived: state.task?.archived === true, cancelled: state.cancelled })).map((state) => state.task?.code ?? state.key)
    const unread = issues.filter((issue) => !known.has(issueRefKey(issue)))
    if (unread.length) for (const issue of (await readIssueRelations(unread).catch(toGithubDomainError)).values()) if (issue.state === "open") open.push(`${issue.repo}#${issue.number}`)
    if (open.length) throw new DomainError(409, `O épico não pode nascer concluído com tarefas abertas: ${open.join(", ")}`, "EPIC_NOT_COMPLETE")
}

/** Confere a tarefa principal e a coluna antes de gravar. Vale também para retomar a própria conversão. */
export async function assertConvertible(input: ConvertEpicInput): Promise<LeanTask> {
    await dbConnect()
    const root = (await DevTask.findById(input.taskId).lean()) as LeanTask | null
    if (!root) throw new DomainError(404, "Tarefa não encontrada", "TASK_NOT_FOUND")
    // Interrompida depois de marcar a tarefa: a mesma operação pode terminar.
    const resuming = root.kind === "epic" && Boolean(await EpicOperation.exists({ key: input.key, kind: "convert", epicTaskId: input.taskId }))
    const problems = resuming ? [] : await rootProblems(root)
    if (problems.length) throw new DomainError(409, problems.join(". "), "EPIC_CONVERSION_BLOCKED", { problems })
    if (input.column.mode === "existing") {
        const { key } = input.column
        const column = (await getBoard()).columns.find((item) => item.key === key)
        if (!column) throw new DomainError(400, "Coluna inválida", "COLUMN_NOT_FOUND")
        const conflict = (await columnConflicts(input.taskId)).get(key)
        if (conflict) throw new DomainError(409, `A coluna "${column.name}" não pode ser a do épico. ${conflict}`, EPIC_ERROR.rootColumn)
    }
    if (input.concluded) await assertChildrenConcluded(input)
    return root
}

async function columnFor(input: ConvertEpicInput, actorId: string): Promise<string | null> {
    const identity = { color: input.color, icon: input.icon, columnName: input.columnName }
    if (input.column.mode === "none") return null
    if (input.column.mode === "new") {
        const known = await Epic.findOne({ taskId: input.taskId }).lean()
        return ensureEpicColumn({ ...identity, columnKey: known?.columnKey ?? null }, actorId)
    }
    const { key } = input.column
    const column = (await getBoard()).columns.find((item) => item.key === key)!
    if (column.name !== input.columnName || column.color !== input.color || column.icon !== input.icon) {
        await updateColumn(key, { name: input.columnName, color: input.color, icon: input.icon, description: column.description ?? "", wipLimit: column.wipLimit }, actorId)
    }
    return key
}

/** Transforma a tarefa em épico. Pode ser repetida: cada passo deixa o que já está certo como está. */
export async function convertRoot(input: ConvertEpicInput, actorId: string): Promise<void> {
    const root = await assertConvertible(input)
    const id = input.taskId
    const columnKey = await columnFor(input, actorId)
    const existing = await Epic.findOne({ taskId: id }).lean()
    await Epic.updateOne(
        { taskId: id },
        { $set: { color: input.color, icon: input.icon, columnName: input.columnName, columnKey, status: input.concluded ? "concluded" : "active", concludedAt: input.concluded ? (existing?.concludedAt ?? new Date()) : null, archivedAt: null }, ...(input.execution ? { $setOnInsert: { execution: { ...executionOf({ execution: null }), ...input.execution } } } : {}) },
        { upsert: true },
    )
    // Sem mexer no `updatedAt`: a conversão não pode vencer uma edição real feita na issue.
    await DevTask.updateOne({ _id: id }, { $set: { kind: "epic", epicId: null, epicOrder: 0 } }, { timestamps: false })
    // A mesa pode ter sido aberta entre a conferência e a gravação.
    if (await AgenticWorkbench.exists({ taskId: id, stage: { $ne: "done" } })) {
        await DevTask.updateOne({ _id: id }, { $set: { kind: root.kind ?? "task" } }, { timestamps: false })
        await Epic.updateOne({ taskId: id }, { $set: { columnKey: null } })
        await Epic.deleteOne({ taskId: id })
        throw new DomainError(409, `${root.code} tem uma mesa não concluída: conclua ou descarte a mesa antes de converter`, "EPIC_CONVERSION_BLOCKED")
    }
    const project = await Project.findById(root.projectId).lean()
    const destination = input.concluded ? (project?.closedColumnKey ?? columnKey) : columnKey
    if (destination && destination !== root.columnId) await moveTask(id, { targetColumn: destination }, actorId, { epic: true })
    if (input.concluded) await pushTaskToIssue(id, { state: "closed" })
}
