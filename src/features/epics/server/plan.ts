import { DomainError } from "@/lib/api/route"
import { DevTask } from "@/lib/db/models/DevTask"
import { EPIC_ERROR } from "../constants"
import type { DependencyEdge } from "../dependency-graph"
import { issueRefKey, parseBlockerKey, taskKey } from "../keys"
import type { EpicChildInput, EpicDependencyInput } from "../schemas"
import { assertOrigins } from "./children"
import { taskIdsByIssue } from "./dependencies"
import { assertLinkChange, loadLinkGraph } from "./graph"
import type { DependencyChange } from "./structure"

/** Conferência completa de um pedido do assistente (criação ou conversão), antes de criar qualquer coisa. */

export interface EpicPlanInput {
    children: readonly EpicChildInput[]
    dependencies: readonly EpicDependencyInput[]
    transfer?: boolean
    /** Mudanças nas dependências de tarefas que já são do épico (edição estrutural). */
    changes?: readonly DependencyChange[]
}

export const childLabel = (child: EpicChildInput, codes: ReadonlyMap<string, string>) => (child.kind === "new" ? child.title : child.kind === "task" ? (codes.get(child.taskId) ?? child.taskId) : `${child.repo}#${child.number}`)

export interface CheckedPlan {
    /** Código de cada tarefa existente citada. */
    codes: Map<string, string>
    /** Tarefas existentes que entram no épico. */
    taskIds: string[]
}

export async function checkEpicPlan(rootNode: string, rootLabel: string, plan: EpicPlanInput): Promise<CheckedPlan> {
    const issueRefs = plan.children.flatMap((child) => (child.kind === "issue" ? [{ repo: child.repo, number: child.number }] : []))
    const changes = plan.changes ?? []
    const blockerIssues = [...plan.dependencies.map((item) => item.blocker), ...changes.flatMap((change) => change.added)].flatMap((blocker) => {
        const ref = parseBlockerKey(blocker)
        return ref?.kind === "issue" ? [ref] : []
    })
    const taskByIssue = await taskIdsByIssue([...issueRefs, ...blockerIssues])
    const nodes = new Map(
        plan.children.map((child) => {
            if (child.kind === "new") return [child.key, `item:${child.key}`]
            if (child.kind === "task") return [child.key, taskKey(child.taskId)]
            const taskId = taskByIssue.get(issueRefKey(child))
            return [child.key, taskId ? taskKey(taskId) : issueRefKey(child)]
        }),
    )
    if (new Set(nodes.values()).size !== nodes.size) throw new DomainError(400, "Há tarefas repetidas na lista", EPIC_ERROR.childInvalid)
    if ([...nodes.values()].includes(rootNode)) throw new DomainError(400, "A tarefa principal não pode ser uma das tarefas do épico", EPIC_ERROR.childInvalid)

    const taskIds = [...nodes.values()].filter((node) => node.startsWith("task:")).map((node) => node.slice(5))
    const tasks = taskIds.length ? await DevTask.find({ _id: { $in: taskIds } }).select({ code: 1, kind: 1, epicId: 1 }).lean() : []
    const codes = new Map(tasks.map((task) => [String(task._id), task.code]))
    if (taskIds.some((id) => !codes.has(id))) throw new DomainError(400, "Uma das tarefas não existe mais", EPIC_ERROR.childInvalid)
    const nested = tasks.filter((task) => task.kind === "epic")
    if (nested.length) throw new DomainError(400, `${nested.map((task) => task.code).join(", ")}: um épico não pode ficar dentro de outro`, EPIC_ERROR.childInvalid)
    const origins = Object.fromEntries(plan.children.flatMap((child) => (child.kind === "task" && child.fromEpicId !== undefined ? [[child.taskId, child.fromEpicId]] : [])))
    assertOrigins(tasks.filter((task) => String(task._id) in origins), origins)
    const others = tasks.filter((task) => task.epicId && taskKey(task.epicId) !== rootNode)
    if (others.length && !plan.transfer) throw new DomainError(409, `${others.map((task) => task.code).join(", ")} já ${others.length === 1 ? "pertence" : "pertencem"} a outro épico: confirme a transferência`, EPIC_ERROR.childOtherEpic, { taskIds: others.map((task) => String(task._id)) })

    const graph = await loadLinkGraph()
    const current = new Set(graph.dependencies.map((edge) => `${edge.blocked}|${edge.blocker}`))
    const blockerNode = (blocker: string) => {
        if (blocker.startsWith("item:")) return nodes.get(blocker.slice(5))!
        const ref = parseBlockerKey(blocker)
        if (ref?.kind !== "issue") return blocker
        const taskId = taskByIssue.get(issueRefKey(ref))
        return taskId ? taskKey(taskId) : issueRefKey(ref)
    }
    const removed = changes.flatMap((change) => change.removed.map(({ blocker }): DependencyEdge => ({ blocked: taskKey(change.taskId), blocker })))
    const wanted = [
        ...plan.dependencies.map((item): DependencyEdge => ({ blocked: nodes.get(item.blocked)!, blocker: blockerNode(item.blocker) })),
        ...changes.flatMap((change) => change.added.map((blocker): DependencyEdge => ({ blocked: taskKey(change.taskId), blocker: blockerNode(blocker) }))),
    ]
    const added = wanted.filter((edge) => !current.has(`${edge.blocked}|${edge.blocker}`))
    const labels = new Map([[rootNode, rootLabel], ...plan.children.map((child): [string, string] => [nodes.get(child.key)!, childLabel(child, codes)])])
    await assertLinkChange(graph, { memberships: [...nodes.values()].map((child) => ({ child, epic: rootNode })), added, removed }, labels)
    return { codes, taskIds }
}
