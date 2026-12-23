import { z } from "zod"
import { issueRefKey, parseIssueRef, taskKey } from "@/features/epics/keys"
import { blockerKeySchema } from "@/features/tasks/schemas"
import { listTasks } from "@/features/tasks/server/service"
import type { TaskDto } from "@/features/tasks/types"
import { OpexToolError } from "./define"

const OBJECT_ID = /^[a-f0-9]{24}$/i

export const objectIdSchema = z.string().trim().regex(OBJECT_ID, "Id inválido (24 caracteres hexadecimais)")

/** Código de issue: `nome#N` ou `dono/nome#N`. */
const ISSUE_CODE = /^((?:[\w.-]+\/)?[\w.-]+)#(\d+)$/

export const taskRefSchema = z.string().trim().min(1).max(120).describe("Código da tarefa (ex.: OPX-123), issue vinculada (ex.: dono/repo#45) ou id")

export const isObjectId = (value: string) => OBJECT_ID.test(value)

/** Aceita id (ObjectId), código (OPX-123, sem diferenciar maiúsculas) ou issue (`repo#N`: a tarefa vinculada a ela). */
export async function resolveTask(ref: string): Promise<{ id: string; task: TaskDto | null }> {
    const value = ref.trim()
    if (OBJECT_ID.test(value)) return { id: value, task: null }
    const issue = value.match(ISSUE_CODE)
    if (issue) {
        const { findIssueTask } = await import("../issue-graph")
        const found = await findIssueTask(issue[1]!, Number(issue[2]))
        if (!found) throw new OpexToolError(`Nenhuma tarefa vinculada à issue "${value}". Use get_issue para ler a issue no GitHub.`)
        const { tasks } = await listTasks(true)
        return { id: found.id, task: tasks.find((task) => task.id === found.id) ?? null }
    }
    const { tasks } = await listTasks(true)
    const found = tasks.find((task) => task.code.toLowerCase() === value.toLowerCase())
    if (!found) throw new OpexToolError(`Tarefa "${value}" não encontrada. Use list_tasks para achar o código certo.`)
    return { id: found.id, task: found }
}

/** Ids das tarefas pedidas, na ordem (qualquer uma não encontrada recusa a lista). */
export async function resolveTaskIds(refs: readonly string[]): Promise<string[]> {
    const codes = refs.some((ref) => !OBJECT_ID.test(ref.trim()) && !ISSUE_CODE.test(ref.trim())) ? new Map((await listTasks(true)).tasks.map((task) => [task.code.toLowerCase(), task.id])) : null
    return Promise.all(refs.map(async (ref) => codes?.get(ref.trim().toLowerCase()) ?? (await resolveTask(ref)).id))
}

/** Bloqueadoras no formato gravado: código ou id vira `task:`, `dono/repo#N` ou URL vira `issue:`. */
export async function resolveBlockerKeys(refs: readonly string[]): Promise<string[]> {
    const keys = refs.map((ref) => {
        const issue = parseIssueRef(ref)
        return issue ? issueRefKey(issue) : blockerKeySchema.safeParse(ref.trim()).success ? ref.trim() : null
    })
    const ids = await resolveTaskIds(refs.filter((_, index) => keys[index] === null))
    return [...new Set(keys.map((key) => key ?? taskKey(ids.shift()!)))]
}

/** Tarefa da lista em formato enxuto para o modelo. */
export function slimTask(task: TaskDto) {
    return {
        id: task.id,
        code: task.code,
        title: task.title,
        column: task.columnId,
        type: task.taskType,
        priority: task.priority,
        project: task.project?.name ?? null,
        projectId: task.project?.id ?? null,
        repo: task.project?.repo ?? null,
        summary: task.summary ?? null,
        tags: task.tags ?? [],
        estimateHours: task.estimate?.hours ?? null,
        archived: task.archived,
        ...(task.kind === "epic" ? { isEpic: true } : {}),
        ...(task.epicId ? { epicId: task.epicId } : {}),
        issue: task.issue?.url ?? null,
        agenticFlow: task.agenticFlow,
        updatedAt: task.updatedAt,
    }
}

/** Texto longo cortado para não estourar o contexto do modelo. */
export function clipText(value: string | null | undefined, max: number): string | null {
    if (value == null) return null
    return value.length > max ? `${value.slice(0, max)}…(+${(value.length - max).toLocaleString("pt-BR")} caracteres)` : value
}

/** Coleta um gerador NDJSON de feature (`delta`/`done`/`error`), devolvendo o `done` ou lançando o erro. */
export async function collectFeatureStream<E extends { type: string }>(events: AsyncIterable<E>): Promise<{ done: Extract<E, { type: "done" }> | null; text: string }> {
    let text = ""
    let done: Extract<E, { type: "done" }> | null = null
    for await (const event of events) {
        if (event.type === "delta") text += String((event as unknown as { text?: string }).text ?? "")
        if (event.type === "error") throw new OpexToolError(String((event as unknown as { message?: string }).message ?? "Falha na geração"))
        if (event.type === "done") done = event as Extract<E, { type: "done" }>
    }
    return { done, text }
}
