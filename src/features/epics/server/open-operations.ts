import { DevTask } from "@/lib/db/models/DevTask"
import { EpicOperation } from "@/lib/db/models/Epic"
import { reservedTaskOfIssue, type GithubIssueLite } from "@/features/github/logic"
import { CLOCK_SLACK_MS, originalMarks } from "@/features/github/server/issue-marks"
import type { ConvertEpicInput, CreateEpicInput } from "../schemas"

/** Operações de épico ainda em aberto vistas pela rotina do GitHub: quem vincula a issue de um item é a própria operação. */

export const ROOT_ITEM = "epic"
export const childItem = (key: string) => `child:${key}`

/** A issue sem vínculo pode ser de um item de uma operação em aberto? Enquanto puder, a rotina não a importa. */
export async function awaitsOpenOperation(project: { id: string; repo: string }, issue: GithubIssueLite): Promise<boolean> {
    const open = await EpicOperation.find({ status: { $ne: "done" } }).select({ kind: 1, items: 1, payload: 1, epicTaskId: 1 }).lean()
    if (!open.length) return false
    const reserved = (taskId: string) => open.some((operation) => operation.items.some((item) => item.taskId === taskId))
    const marked = reservedTaskOfIssue(issue.body)
    if (marked) return reserved(marked)

    // Sem a marca na descrição (alguém a editou), só interessa o item que pode ter criado uma issue neste repositório.
    const createdAt = issue.createdAt ? new Date(issue.createdAt).getTime() : Date.now()
    const roots = await DevTask.find({ _id: { $in: open.flatMap((operation) => operation.epicTaskId ?? []) } }).select({ projectId: 1 }).lean()
    const possible = open.some((operation) => {
        const payload = operation.payload as CreateEpicInput | ConvertEpicInput
        const requested = operation.kind === "create" ? (payload as CreateEpicInput).projectId : null
        const rootProject = roots.find((root) => String(root._id) === operation.epicTaskId)?.projectId ?? requested
        const projectOf = new Map<string, string | null>(payload.children.flatMap((child) => (child.kind === "new" ? [[childItem(child.key), child.projectId ?? rootProject] as const] : [])))
        if (operation.kind === "create") projectOf.set(ROOT_ITEM, requested)
        return operation.items.some((item) => item.status !== "done" && item.startedAt && projectOf.get(item.key) === project.id && new Date(item.startedAt).getTime() - CLOCK_SLACK_MS <= createdAt)
    })
    if (!possible) return false
    const original = (await originalMarks(project.repo, [issue.number])).get(issue.number)
    // Sem como saber, a issue espera: importá-la poderia tomar a de um item da operação.
    if (original?.unknown) return true
    return Boolean(original?.taskId && reserved(original.taskId))
}
