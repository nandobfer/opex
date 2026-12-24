import { DomainError } from "@/lib/api/route"
import { DevTask } from "@/lib/db/models/DevTask"
import { TaskDependency } from "@/lib/db/models/Epic"
import { EPIC_ERROR } from "../constants"
import { dependencyIssueMessage, validateLinkChange, type DependencyIssue, type LinkChange, type LinkGraph } from "../dependency-graph"
import { parseBlockerKey, taskKey } from "../keys"

/** Grafo gravado (dependências e filiações). Leia dentro de `withLinksLock` quando for gravar em seguida. */
export async function loadLinkGraph(): Promise<LinkGraph> {
    const [dependencies, children] = await Promise.all([
        TaskDependency.find({ parked: null }).select({ taskId: 1, blockerKey: 1 }).lean(),
        DevTask.find({ epicId: { $ne: null } }).select({ epicId: 1 }).lean(),
    ])
    return {
        dependencies: dependencies.map((item) => ({ blocked: taskKey(item.taskId), blocker: item.blockerKey })),
        epicOf: new Map(children.flatMap((child) => (child.epicId ? [[taskKey(String(child._id)), taskKey(child.epicId)] as const] : []))),
    }
}

/** Códigos legíveis dos nós citados nos problemas (`extra`: nós que ainda não são tarefas). */
export async function describeIssues(issues: readonly DependencyIssue[], extra: ReadonlyMap<string, string> = new Map()): Promise<string[]> {
    const nodes = new Set(issues.flatMap((issue) => [issue.edge.blocked, issue.edge.blocker, ...(issue.path ?? [])]))
    const ids = [...nodes].flatMap((node) => {
        const ref = parseBlockerKey(node)
        return ref?.kind === "task" && !extra.has(node) ? [ref.id] : []
    })
    const tasks = ids.length ? await DevTask.find({ _id: { $in: ids } }).select({ code: 1 }).lean() : []
    const codes = new Map(tasks.map((task) => [taskKey(String(task._id)), task.code]))
    const label = (node: string) => extra.get(node) ?? codes.get(node) ?? node.replace(/^(issue|task|deleted):/, "")
    return issues.map((issue) => dependencyIssueMessage(issue, label))
}

/** Recusa a alteração que cria ciclo, duplicata, autorreferência ou raiz bloqueando as próprias filhas. */
export async function assertLinkChange(graph: LinkGraph, change: LinkChange, extra?: ReadonlyMap<string, string>): Promise<void> {
    const issues = validateLinkChange(graph, change)
    if (!issues.length) return
    const messages = await describeIssues(issues, extra)
    throw new DomainError(409, messages.join(". "), EPIC_ERROR.dependencyInvalid, { issues: messages })
}
