import { runAfterResponse } from "@/lib/after-response"
import { AgenticWorkbench } from "@/lib/db/models/Agentic"
import { DevTask } from "@/lib/db/models/DevTask"
import { Epic, TaskDelivery, TaskDependency, type IDeliveryPr, type ITaskDelivery } from "@/lib/db/models/Epic"
import { GithubIssueLink } from "@/lib/db/models/Github"
import { Project } from "@/lib/db/models/Project"
import { logger } from "@/lib/logger"
import { repoFromPrUrl } from "@/features/agentic/logic"
import { GithubError, githubGraphql } from "@/features/github/client"
import { errorMessage } from "@/features/github/server/errors"
import { declaresClosing, matchesTaskCode, mergeDeliveryPrs } from "../delivery-proof"
import { issueRefKey, parseBlockerKey, taskKey } from "../keys"
import { publishDependenciesUpdated, publishEpicUpdated, wakeQueues } from "./events"
import { loadNodeStates, type NodeState } from "./states"

/**
 * Entregas: guarda os PRs de cada tarefa/issue (fatos). O merge da mesa é gravado na hora; o resto é lido do GitHub em
 * lote, só para o que ainda não tem merge comprovado. Quem decide se há prova é `proofOf`, na leitura.
 */

const BATCH = 10
const PR_FIELDS = "number title url state mergedAt baseRefName mergeCommit { oid } repository { nameWithOwner }"
const ISSUE_FIELDS = `state stateReason closedByPullRequestsReferences(first: 20, includeClosedPrs: true) { nodes { ${PR_FIELDS} } } timelineItems(last: 60, itemTypes: [CROSS_REFERENCED_EVENT]) { nodes { ... on CrossReferencedEvent { source { ... on PullRequest { ${PR_FIELDS} body } } } } }`

interface RawPr {
    number?: number
    title?: string
    url?: string
    state?: string
    mergedAt?: string | null
    baseRefName?: string
    mergeCommit?: { oid: string } | null
    repository?: { nameWithOwner: string } | null
    body?: string | null
}

interface RawIssue {
    state: string
    stateReason: string | null
    closedByPullRequestsReferences?: { nodes: (RawPr | null)[] } | null
    timelineItems?: { nodes: ({ source?: RawPr | null } | null)[] } | null
}

type RawRepo = { defaultBranchRef: { name: string } | null } & Record<string, unknown>

interface Subject {
    key: string
    repo: string
    issue: number | null
    code: string | null
    /** PRs das mesas da tarefa. */
    prs: number[]
}

function toPr(raw: RawPr | null | undefined, repo: string, via: IDeliveryPr["via"]): IDeliveryPr | null {
    // Só vale PR do repositório da tarefa: a branch de destino é a dele.
    if (!raw?.number || !raw.url || raw.repository?.nameWithOwner.toLowerCase() !== repo) return null
    const state = raw.state?.toLowerCase()
    return {
        repo,
        number: raw.number,
        url: raw.url,
        title: raw.title ?? "",
        state: state === "merged" ? "merged" : state === "open" ? "open" : "closed",
        baseRef: raw.baseRefName ?? "",
        mergeSha: raw.mergeCommit?.oid ?? null,
        mergedAt: raw.mergedAt ? new Date(raw.mergedAt) : null,
        via,
    }
}

/** PRs que contam como entrega da tarefa: o da mesa, o que fecha a issue e o que traz o código dela no título. */
export function deliveryPrsOf(subject: Subject, issue: RawIssue | null, workbenchPrs: readonly (RawPr | null)[]): IDeliveryPr[] {
    const cited = (issue?.timelineItems?.nodes ?? []).flatMap((node) => {
        const raw = node?.source
        if (!raw?.number) return []
        if (subject.issue !== null && declaresClosing(raw.body, subject.repo, subject.issue)) return [toPr(raw, subject.repo, "closes")]
        return matchesTaskCode(raw.title ?? "", subject.code) ? [toPr(raw, subject.repo, "code")] : []
    })
    const found = [...cited, ...(issue?.closedByPullRequestsReferences?.nodes ?? []).map((raw) => toPr(raw, subject.repo, "closes")), ...workbenchPrs.map((raw) => toPr(raw, subject.repo, "workbench"))]
    return mergeDeliveryPrs([], found.filter((pr): pr is IDeliveryPr => pr !== null))
}

/** Tarefas/issues a consultar. Épico vira as filhas dele; plugin não tem PR. */
async function subjectsOf(keys: readonly string[]): Promise<Subject[]> {
    const refs = [...new Set(keys)].map(parseBlockerKey)
    const ids = refs.flatMap((ref) => (ref?.kind === "task" ? [ref.id] : []))
    const tasks = ids.length ? await DevTask.find({ $or: [{ _id: { $in: ids } }, { epicId: { $in: ids } }] }).select({ code: 1, projectId: 1, taskType: 1, kind: 1 }).lean() : []
    const own = tasks.filter((task) => task.kind !== "epic" && task.taskType !== "plugin")
    const taskIds = own.map((task) => String(task._id))
    const [projects, links, workbenches] = own.length
        ? await Promise.all([
              Project.find({ _id: { $in: [...new Set(own.map((task) => task.projectId))] } }).select({ repo: 1 }).lean(),
              GithubIssueLink.find({ taskId: { $in: taskIds } }).sort({ createdAt: 1 }).lean(),
              AgenticWorkbench.find({ taskId: { $in: taskIds }, pr: { $ne: null } }).select({ taskId: 1, pr: 1 }).lean(),
          ])
        : [[], [], []]
    const repoOf = new Map(projects.map((project) => [String(project._id), project.repo]))
    const linkOf = new Map(links.map((link) => [link.taskId, link]))
    const subjects = own.flatMap((task): Subject[] => {
        const id = String(task._id)
        const link = linkOf.get(id)
        const repo = (link?.repo ?? repoOf.get(task.projectId))?.toLowerCase()
        if (!repo) return []
        const prs = workbenches.filter((doc) => doc.taskId === id && doc.pr && repoFromPrUrl(doc.pr.url)?.toLowerCase() === repo).map((doc) => doc.pr!.number)
        return [{ key: taskKey(id), repo, issue: link?.number ?? null, code: task.code, prs }]
    })
    for (const ref of refs) if (ref?.kind === "issue") subjects.push({ key: issueRefKey(ref), repo: ref.repo.toLowerCase(), issue: ref.number, code: null, prs: [] })
    return subjects
}

async function readBatch(repo: string, subjects: readonly Subject[]): Promise<void> {
    const [owner, name] = repo.split("/")
    const issues = [...new Set(subjects.flatMap((subject) => (subject.issue === null ? [] : [subject.issue])))]
    const pulls = [...new Set(subjects.flatMap((subject) => subject.prs))]
    const fields = [...issues.map((number) => `i${number}: issue(number: ${number}) { ${ISSUE_FIELDS} }`), ...pulls.map((number) => `p${number}: pullRequest(number: ${number}) { ${PR_FIELDS} }`)]
    const data = await githubGraphql<{ repository: RawRepo | null }>(`query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { defaultBranchRef { name } ${fields.join("\n")} } }`, { owner, name }, { label: "épicos: entregas" })
    const repository = data?.repository
    if (!repository) throw new GithubError(`Repositório ${repo} não encontrado (ou o token não tem acesso)`, "NOT_FOUND", 404)
    // Lidos agora, e não antes da consulta: um merge gravado pela mesa nesse intervalo não se perde.
    const known = new Map((await TaskDelivery.find({ key: { $in: subjects.map((subject) => subject.key) } }).lean()).map((item) => [item.key, item as ITaskDelivery]))
    for (const subject of subjects) {
        const issue = subject.issue === null ? null : ((repository[`i${subject.issue}`] as RawIssue | null | undefined) ?? null)
        const read = deliveryPrsOf(
            subject,
            issue,
            subject.prs.map((number) => (repository[`p${number}`] as RawPr | null | undefined) ?? null),
        )
        const prs = mergeDeliveryPrs((known.get(subject.key)?.prs ?? []).filter((pr) => pr.repo.toLowerCase() === repo), read)
        const missing = subject.issue !== null && !issue
        await TaskDelivery.updateOne(
            { key: subject.key },
            {
                $set: {
                    prs,
                    defaultBranch: repository.defaultBranchRef?.name ?? null,
                    checkedAt: new Date(),
                    error: missing ? `issue ${repo}#${subject.issue} não encontrada` : null,
                    ...(issue ? { issueState: issue.state.toLowerCase() === "closed" ? "closed" : "open", issueStateReason: issue.stateReason?.toLowerCase() ?? null } : {}),
                },
            },
            { upsert: true },
        )
    }
}

const fingerprint = (state: NodeState | undefined) => (!state ? "" : state.proof.delivered ? "ok" : `${state.proof.reason}:${state.proof.message}`)

/** Dependentes de cada bloqueadora, contando os épicos a que ela pertence (o épico entrega pelas filhas). */
export async function notifyDeliveriesChanged(keys: readonly string[], released: boolean): Promise<void> {
    if (!keys.length) return
    const ids = keys.flatMap((key) => {
        const ref = parseBlockerKey(key)
        return ref?.kind === "task" ? [ref.id] : []
    })
    const tasks = ids.length ? await DevTask.find({ _id: { $in: ids } }).select({ epicId: 1 }).lean() : []
    const ownEpics = tasks.flatMap((task) => (task.epicId ? [task.epicId] : []))
    const dependents = await TaskDependency.find({ blockerKey: { $in: [...new Set([...keys, ...ownEpics.map(taskKey)])] } }).select({ taskId: 1 }).lean()
    const taskIds = [...new Set(dependents.map((item) => item.taskId))]
    const blocked = taskIds.length ? await DevTask.find({ _id: { $in: taskIds } }).select({ epicId: 1 }).lean() : []
    await publishDependenciesUpdated(taskIds)
    for (const epicId of new Set([...ownEpics, ...blocked.flatMap((task) => (task.epicId ? [task.epicId] : []))])) await publishEpicUpdated(epicId, "updated")
    if (released) wakeQueues(taskIds)
}

/** Consulta as entregas no GitHub e avisa quem dependia delas. Nunca lança: a falha fica gravada na entrega. */
export async function refreshDeliveries(keys: readonly string[]): Promise<{ checked: number; failed: number }> {
    const result = { checked: 0, failed: 0 }
    const subjects = await subjectsOf(keys)
    if (!subjects.length) return result
    const subjectKeys = subjects.map((subject) => subject.key)
    const before = await loadNodeStates(subjectKeys)
    const byRepo = Map.groupBy(subjects, (subject) => subject.repo)
    for (const [repo, items] of byRepo) {
        for (let start = 0; start < items.length; start += BATCH) {
            const chunk = items.slice(start, start + BATCH)
            try {
                await readBatch(repo, chunk)
                result.checked += chunk.length
            } catch (error) {
                logger.warn({ err: error, repo }, "[epics] Falha ao consultar as entregas no GitHub")
                for (const { key } of chunk) await TaskDelivery.updateOne({ key }, { $set: { error: errorMessage(error) } }, { upsert: true })
                result.failed += chunk.length
            }
        }
    }
    const after = await loadNodeStates(subjectKeys)
    const changed = subjectKeys.filter((key) => fingerprint(before.get(key)) !== fingerprint(after.get(key)))
    await notifyDeliveriesChanged(
        changed,
        changed.some((key) => after.get(key)?.proof.delivered),
    )
    return result
}

export function refreshDeliveriesLater(keys: readonly string[]): void {
    if (keys.length) runAfterResponse("epics-deliveries", () => refreshDeliveries(keys).then(() => undefined))
}

/** Filhas do épico e o que bloqueia cada uma, sem o que já está comprovado. */
export async function epicDeliveryKeys(epicIds: readonly string[]): Promise<string[]> {
    if (!epicIds.length) return []
    const children = await DevTask.find({ epicId: { $in: [...epicIds] } }).select({ _id: 1 }).lean()
    const ids = children.map((child) => String(child._id))
    const blockers = ids.length ? await TaskDependency.find({ taskId: { $in: ids } }).select({ blockerKey: 1 }).lean() : []
    return unprovenKeys([...ids.map(taskKey), ...blockers.map((item) => item.blockerKey)])
}

async function unprovenKeys(keys: readonly string[]): Promise<string[]> {
    const unique = [...new Set(keys)].filter((key) => parseBlockerKey(key)?.kind !== "deleted")
    const states = await loadNodeStates(unique)
    return unique.filter((key) => !states.get(key)?.proof.delivered)
}

export function refreshEpicDeliveriesLater(epicId: string): void {
    runAfterResponse("epics-deliveries", async () => {
        await refreshDeliveries(await epicDeliveryKeys([epicId]))
    })
}

/** O que a rotina confere: épicos ativos e as bloqueadoras das demais tarefas, só o que falta comprovar. */
export async function pendingDeliveryKeys(): Promise<string[]> {
    const [epics, dependencies] = await Promise.all([Epic.find({ status: "active" }).select({ taskId: 1 }).lean(), TaskDependency.find({ parked: null }).select({ taskId: 1, blockerKey: 1 }).lean()])
    const open = new Set((await DevTask.find({ _id: { $in: [...new Set(dependencies.map((item) => item.taskId))] }, archived: { $ne: true } }).select({ _id: 1 }).lean()).map((task) => String(task._id)))
    const fromEpics = await epicDeliveryKeys(epics.map((epic) => epic.taskId))
    const fromTasks = await unprovenKeys(dependencies.filter((item) => open.has(item.taskId)).map((item) => item.blockerKey))
    return [...new Set([...fromEpics, ...fromTasks])]
}

/** Merge visto pela mesa: gravado na hora com a branch de destino; sem ela, a entrega é lida do GitHub. */
export async function recordWorkbenchMerge(taskId: string, pr: { url: string; number: number; mergedAt: Date | null; mergeCommitSha: string | null; baseRef?: string | null }): Promise<void> {
    const key = taskKey(taskId)
    const repo = repoFromPrUrl(pr.url)?.toLowerCase()
    if (!repo || !pr.baseRef) {
        refreshDeliveriesLater([key])
        return
    }
    const known = await TaskDelivery.findOne({ key }).lean()
    const fact: IDeliveryPr = { repo, number: pr.number, url: pr.url, title: "", state: "merged", baseRef: pr.baseRef, mergeSha: pr.mergeCommitSha, mergedAt: pr.mergedAt, via: "workbench" }
    await TaskDelivery.updateOne({ key }, { $set: { prs: mergeDeliveryPrs(known?.prs ?? [], [fact]), checkedAt: new Date(), error: null } }, { upsert: true })
    await notifyDeliveriesChanged([key], true)
}
