import { AgenticCentral } from "@/lib/db/models/Agentic"
import { DevTask, type IDevTask } from "@/lib/db/models/DevTask"
import { Epic, TaskDelivery, type IEpic, type ITaskDelivery } from "@/lib/db/models/Epic"
import { GithubIssueLink } from "@/lib/db/models/Github"
import { Project, type IProject } from "@/lib/db/models/Project"
import { parseCentralConfig } from "@/features/agentic/logic"
import { DEPENDENCY_REASONS } from "../constants"
import { proofOf, type DeliveryProof } from "../delivery-proof"
import { issueRefKey, parseBlockerKey, taskKey } from "../keys"
import { countsInProgress } from "../progress"

/**
 * Situação das tarefas e issues envolvidas nas dependências. Lê **somente o banco local** (nunca o GitHub): é usada
 * dentro da trava de vagas da central.
 */

export type LeanTask = IDevTask & { _id: unknown }
export type LeanProject = IProject & { _id: unknown }

export interface NodeState {
    key: string
    task: LeanTask | null
    project: LeanProject | null
    issue: { repo: string; number: number; url: string; state: "open" | "closed"; stateReason: string | null } | null
    /** Na coluna de conclusão do projeto (épico: concluído). */
    concluded: boolean
    cancelled: boolean
    proof: DeliveryProof
    checkedAt: Date | null
}

export const isCancelledIssue = (issue: { state: string; stateReason: string | null } | null | undefined) => issue?.state === "closed" && issue.stateReason?.toLowerCase() === "not_planned"

/** Branch de destino do PR por projeto (centrais); projeto sem central fica fora do mapa. */
export async function targetBranchesByProject(projectIds: readonly string[]): Promise<Map<string, string>> {
    if (!projectIds.length) return new Map()
    const centrals = await AgenticCentral.find({ projectId: { $in: [...projectIds] } }).select({ projectId: 1, config: 1 }).lean()
    return new Map(centrals.map((central) => [central.projectId, parseCentralConfig(central.config).git.prTargetBranch]))
}

const undelivered = (reason: keyof typeof DEPENDENCY_REASONS): DeliveryProof => ({ delivered: false, reason, message: DEPENDENCY_REASONS[reason], pr: null })

/** Um épico entrega quando está concluído e todas as filhas que contam têm merge comprovado. */
function epicProof(epic: IEpic | undefined, children: readonly NodeState[]): DeliveryProof {
    if (epic?.status !== "concluded" && !epic?.concludedAt) return undelivered("epic_open")
    const counted = children.filter((child) => countsInProgress({ concluded: child.concluded, delivered: child.proof.delivered, archived: child.task?.archived === true, cancelled: child.cancelled }))
    if (!counted.length || counted.some((child) => !child.proof.delivered)) return undelivered("epic_unproven")
    const last = counted.map((child) => child.proof).findLast((proof) => proof.delivered)
    return last?.delivered ? { delivered: true, pr: last.pr } : undelivered("epic_unproven")
}

/** Situação de cada nó (`task:<id>` ou `issue:<repo>#<n>`); nó inexistente fica fora do mapa. */
export async function loadNodeStates(keys: readonly string[]): Promise<Map<string, NodeState>> {
    const states = new Map<string, NodeState>()
    const refs = [...new Set(keys)].map((key) => ({ key, ref: parseBlockerKey(key) }))
    const taskIds = refs.flatMap(({ ref }) => (ref?.kind === "task" ? [ref.id] : []))
    const issues = refs.flatMap(({ ref }) => (ref?.kind === "issue" ? [ref] : []))
    if (!taskIds.length && !issues.length) return states

    const direct = taskIds.length ? await DevTask.find({ _id: { $in: taskIds } }).lean() : []
    const epicIds = direct.filter((task) => task.kind === "epic").map((task) => String(task._id))
    const [children, epics] = epicIds.length ? await Promise.all([DevTask.find({ epicId: { $in: epicIds } }).lean(), Epic.find({ taskId: { $in: epicIds } }).lean()]) : [[], []]
    const tasks = new Map([...direct, ...children].map((task) => [String(task._id), task as LeanTask]))

    const ids = [...tasks.keys()]
    const issueRepos = [...new Set(issues.map((issue) => issue.repo))]
    const [projects, links, deliveries] = await Promise.all([
        Project.find(issueRepos.length ? {} : { _id: { $in: [...new Set([...tasks.values()].map((task) => task.projectId))] } }).lean(),
        ids.length ? GithubIssueLink.find({ taskId: { $in: ids } }).sort({ createdAt: 1 }).lean() : [],
        TaskDelivery.find({ key: { $in: [...ids.map(taskKey), ...issues.map(issueRefKey)] } }).lean(),
    ])
    const projectById = new Map(projects.map((project) => [String(project._id), project as LeanProject]))
    const projectByRepo = new Map(projects.map((project) => [project.repo.toLowerCase(), project as LeanProject]))
    const linkByTask = new Map(links.map((link) => [link.taskId, link]))
    const deliveryByKey = new Map(deliveries.map((delivery) => [delivery.key, delivery as ITaskDelivery]))
    const targets = await targetBranchesByProject([...projectById.keys()])

    const taskState = (task: LeanTask): NodeState => {
        const id = String(task._id)
        const project = projectById.get(task.projectId) ?? null
        const link = linkByTask.get(id)
        const issue = link ? { repo: link.repo, number: link.number, url: link.url, state: link.issueState, stateReason: link.issueStateReason ?? null } : null
        const delivery = deliveryByKey.get(taskKey(id))
        const proof = proofOf(delivery, targets.get(task.projectId) ?? null)
        const cancelled = isCancelledIssue(issue)
        return {
            key: taskKey(id),
            task,
            project,
            issue,
            concluded: Boolean(project?.closedColumnKey) && project?.closedColumnKey === task.columnId,
            cancelled,
            proof: !proof.delivered && cancelled ? undelivered("cancelled") : !proof.delivered && task.taskType === "plugin" ? undelivered("no_pr_possible") : proof,
            checkedAt: delivery?.checkedAt ?? null,
        }
    }

    for (const task of tasks.values()) states.set(taskKey(String(task._id)), taskState(task))
    for (const epicId of epicIds) {
        const state = states.get(taskKey(epicId))!
        const epic = epics.find((item) => item.taskId === epicId) as IEpic | undefined
        const own = children.filter((child) => child.epicId === epicId).map((child) => states.get(taskKey(String(child._id)))!)
        states.set(state.key, { ...state, concluded: epic?.status === "concluded", cancelled: false, proof: epicProof(epic, own) })
    }
    for (const ref of issues) {
        const key = issueRefKey(ref)
        const delivery = deliveryByKey.get(key)
        const project = projectByRepo.get(ref.repo.toLowerCase()) ?? null
        const issue = { repo: ref.repo, number: ref.number, url: `https://github.com/${ref.repo}/issues/${ref.number}`, state: delivery?.issueState ?? ("open" as const), stateReason: delivery?.issueStateReason ?? null }
        const proof = proofOf(delivery, project ? (targets.get(String(project._id)) ?? null) : null)
        const cancelled = isCancelledIssue(issue)
        states.set(key, { key, task: null, project, issue, concluded: false, cancelled, proof: !proof.delivered && cancelled ? undelivered("cancelled") : proof, checkedAt: delivery?.checkedAt ?? null })
    }
    return states
}
