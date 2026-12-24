import { Types } from "mongoose"
import { EnvironmentDeploy } from "@/features/environments/server/models"
import { GithubError, githubGetWithPublicFallback } from "@/features/github/client"
import { AgenticWorkbench } from "@/lib/db/models/Agentic"
import { DevTask } from "@/lib/db/models/DevTask"
import { TaskDelivery } from "@/lib/db/models/Epic"
import { ObservabilityDiff, ObservabilityRelease, type IObservabilityDiff, type IObservabilityRelease } from "@/lib/db/models/Observability"
import { TelemetryRelease, type ITelemetryRelease } from "@/lib/db/models/Telemetry"
import { DAY_MS, HISTORY_RETENTION_DAYS, OPEX_PROJECT, type ObservabilityEnvironment } from "../constants"
import { commitPair, releaseName, releaseSpans, sameCommit, spansWithCommit, type CommitDiff, type ReleaseSpan } from "../logic/releases"
import type { DeliveriesState, DeliveryDto, ReleaseChangeDto, ReleaseDto } from "../types"
import { listObservedProjects, type ObservedProject } from "./registry"
import type { ReadWindow } from "./scope"

const expiry = (from: number) => new Date(from + HISTORY_RETENTION_DAYS * DAY_MS)
const COMMIT_LENGTH = 12
const COMPARE_PAGES = 5
const BASELINE_PAGES = 3
const DIFFS_PER_RUN = 10

type FoundRelease = Pick<IObservabilityRelease, "project" | "environment" | "releaseId" | "version" | "commit" | "starts" | "source">

async function opexReleases(): Promise<FoundRelease[]> {
    const releases = await TelemetryRelease.find({}).lean<ITelemetryRelease[]>()
    return releases.map(({ environment, buildId, version, commit, startedAt, starts }) => ({ project: OPEX_PROJECT, environment, releaseId: buildId, version, commit, starts: starts?.length ? starts : [startedAt], source: "telemetry" }))
}

/** Depois de trocar o ambiente valem a versão que estava no ar na troca e os deploys seguintes: as anteriores não são reescritas. */
async function deployedReleases({ id, doc: { environmentId, environmentSince } }: ObservedProject): Promise<FoundRelease[]> {
    if (!environmentId) return []
    const all = await EnvironmentDeploy.find({ environmentId, kind: { $in: ["deploy", "move"] }, status: "success", commit: { $ne: null }, finishedAt: { $ne: null } })
        .select({ commit: 1, version: 1, finishedAt: 1 })
        .sort({ finishedAt: 1 })
        .lean()
    const since = environmentSince ? new Date(environmentSince) : null
    const live = since ? all.filter(({ finishedAt }) => finishedAt && finishedAt <= since).at(-1) : undefined
    const deploys = since ? [...(live ? [{ ...live, finishedAt: since }] : []), ...all.filter(({ finishedAt }) => finishedAt && finishedAt > since)] : all
    const found = new Map<string, FoundRelease>()
    for (const { commit, version, finishedAt } of deploys) {
        if (!commit || !finishedAt) continue
        const releaseId = commit.slice(0, COMMIT_LENGTH)
        const release = found.get(releaseId)
        if (release) release.starts.push(finishedAt)
        else found.set(releaseId, { project: id, environment: "production", releaseId, version: version ?? null, commit, starts: [finishedAt], source: "deploy" })
    }
    return [...found.values()]
}

/** Copia as versões que estiveram no ar. Devolve os projetos em que algo mudou. */
export async function syncReleases(now: Date): Promise<string[]> {
    const changed: string[] = []
    for (const project of await listObservedProjects()) {
        const releases = project.id === OPEX_PROJECT ? await opexReleases() : await deployedReleases(project)
        if (releases.length === 0) continue
        const result = await ObservabilityRelease.bulkWrite(
            releases.map(({ starts, ...release }) => ({
                updateOne: {
                    filter: { _id: `${release.project}|${release.environment}|${release.releaseId}` },
                    update: { $set: release, $addToSet: { starts: { $each: starts } }, $setOnInsert: { expiresAt: expiry(now.getTime()) } },
                    upsert: true,
                },
            })),
            { ordered: false },
        )
        // A versão no ar não vence, mesmo sem deploy novo por mais de um ano.
        await ObservabilityRelease.updateMany({ project: project.id, releaseId: { $in: releases.map(({ releaseId }) => releaseId) }, expiresAt: { $lt: expiry(now.getTime() - 30 * DAY_MS) } }, { $set: { expiresAt: expiry(now.getTime()) } })
        if (result.upsertedCount + result.modifiedCount > 0) changed.push(project.id)
    }
    return changed
}

interface CompareReply {
    status: "ahead" | "behind" | "diverged" | "identical"
    total_commits: number
    commits: { sha: string }[]
}

async function commitsBetween(repository: string, base: string, head: string) {
    const shas: string[] = []
    let reply: CompareReply | null = null
    for (let page = 1; page <= COMPARE_PAGES; page++) {
        reply = await githubGetWithPublicFallback<CompareReply>(`/repos/${repository}/compare/${base}...${head}?per_page=100&page=${page}`)
        shas.push(...reply.commits.map(({ sha }) => sha.slice(0, COMMIT_LENGTH)))
        if (reply.commits.length === 0 || shas.length >= reply.total_commits) break
    }
    return { status: reply?.status ?? "identical", shas, truncated: shas.length < (reply?.total_commits ?? 0) }
}

/** Commits que entraram e saíram na troca. Uma volta a uma versão anterior (rollback) só tem retirados. */
async function readDiff(repository: string, base: string | null, head: string): Promise<CommitDiff & { truncated: boolean }> {
    if (!base) {
        const added: string[] = []
        for (let page = 1; page <= BASELINE_PAGES; page++) {
            const commits = await githubGetWithPublicFallback<{ sha: string }[]>(`/repos/${repository}/commits?sha=${head}&per_page=100&page=${page}`)
            added.push(...commits.map(({ sha }) => sha.slice(0, COMMIT_LENGTH)))
            if (commits.length < 100) return { added, removed: [], truncated: false }
        }
        return { added, removed: [], truncated: true }
    }
    const forward = await commitsBetween(repository, base, head)
    if (forward.status === "ahead" || forward.status === "identical") return { added: forward.shas, removed: [], truncated: forward.truncated }
    const backward = await commitsBetween(repository, head, base)
    return { added: forward.shas, removed: backward.shas, truncated: forward.truncated || backward.truncated }
}

const pairsOf = (spans: readonly ReleaseSpan[]) =>
    spans.flatMap((span, index) => {
        const base = spans[index - 1]?.commit ?? null
        return span.commit && span.commit !== base ? [{ base, head: span.commit }] : []
    })

type DiffResult = Pick<IObservabilityDiff, "state" | "added" | "removed" | "truncated" | "message">

/** Confere a troca no repositório atual e, se ela não existir nele, nos anteriores. A falha mostrada é a do atual. */
async function compareIn(repositories: readonly string[], base: string | null, head: string): Promise<DiffResult> {
    let failure: string | null = null
    for (const repository of repositories) {
        try {
            return { state: "ok", message: null, ...(await readDiff(repository, base, head)) } as DiffResult
        } catch (error) {
            if (!(error instanceof GithubError)) throw error
            failure ??= error.message
        }
    }
    return { state: "failed", added: [], removed: [], truncated: false, message: failure }
}

/** Consulta no GitHub as trocas ainda não conferidas, das mais recentes para as antigas. A falha é repetida com espera crescente. */
export async function syncDiffs(now: Date): Promise<string[]> {
    const changed: string[] = []
    let left = DIFFS_PER_RUN
    for (const project of await listObservedProjects()) {
        if (project.repositories.length === 0) continue
        const releases = await ObservabilityRelease.find({ project: project.id, environment: "production" }).lean<IObservabilityRelease[]>()
        const pairs = pairsOf(releaseSpans(releases.map(({ releaseId, commit, starts }) => ({ id: releaseId, commit, starts })), now.getTime())).reverse()
        if (pairs.length === 0) continue
        const known = new Map((await ObservabilityDiff.find({ project: project.id }).select({ state: 1, attempts: 1, checkedAt: 1 }).lean<Pick<IObservabilityDiff, "_id" | "state" | "attempts" | "checkedAt">[]>()).map((diff) => [diff._id, diff]))
        for (const { base, head } of pairs) {
            const id = `${project.id}|${commitPair(base, head)}`
            const previous = known.get(id)
            if (previous?.state === "ok") continue
            if (previous && now.getTime() - previous.checkedAt.getTime() < Math.min(DAY_MS, 15 * 60_000 * 2 ** previous.attempts)) continue
            if (left-- <= 0) return changed
            const result = await compareIn(project.repositories, base, head)
            await ObservabilityDiff.updateOne({ _id: id }, { $set: { project: project.id, ...result, checkedAt: now, expiresAt: expiry(now.getTime()) }, $inc: { attempts: 1 } }, { upsert: true })
            if (result.state === "ok" && !changed.includes(project.id)) changed.push(project.id)
        }
    }
    return changed
}

interface MergedDelivery {
    taskId: string
    sha: string
    pr: DeliveryDto["pr"]
}

/** Merges conhecidos do repositório: a prova dos épicos e o PR da mesa, que cobre as tarefas avulsas. */
async function mergedDeliveries(repository: string, task?: string): Promise<MergedDelivery[]> {
    const prefix = `https://github.com/${repository}/pull/`
    const [deliveries, workbenches] = await Promise.all([
        TaskDelivery.find({ key: task ? `task:${task}` : /^task:/, prs: { $elemMatch: { repo: repository, state: "merged", mergeSha: { $ne: null } } } }).select({ key: 1, prs: 1 }).lean(),
        AgenticWorkbench.find({ ...(task ? { taskId: task } : {}), "pr.mergeCommitSha": { $ne: null }, "pr.url": { $gte: prefix, $lt: `${prefix}\uffff` } }).select({ taskId: 1, "pr.url": 1, "pr.number": 1, "pr.mergedAt": 1, "pr.mergeCommitSha": 1 }).lean(),
    ])
    const found = new Map<string, MergedDelivery>()
    const add = (item: MergedDelivery) => found.set(`${item.taskId}|${item.sha.slice(0, COMMIT_LENGTH)}`, item)
    for (const { taskId, pr } of workbenches) if (pr?.mergeCommitSha) add({ taskId, sha: pr.mergeCommitSha, pr: { repo: repository, number: pr.number, url: pr.url, mergedAt: pr.mergedAt?.toISOString() ?? null } })
    for (const { key, prs } of deliveries) {
        for (const pr of prs) if (pr.repo === repository && pr.state === "merged" && pr.mergeSha) add({ taskId: key.slice("task:".length), sha: pr.mergeSha, pr: { repo: repository, number: pr.number, url: pr.url, mergedAt: pr.mergedAt?.toISOString() ?? null } })
    }
    return [...found.values()]
}

const deliveriesIn = async (repositories: readonly string[], task?: string) => (await Promise.all(repositories.map((repository) => mergedDeliveries(repository, task)))).flat()

/**
 * Merges que contam como entrega do projeto. De um repositório anterior, só o que esteve numa versão publicada. `compared` são as
 * comparações do projeto, quando quem chama já as leu.
 */
async function receivedIn({ id, repository }: ObservedProject, deliveries: readonly MergedDelivery[], compared: readonly IObservabilityDiff[] | null = null): Promise<MergedDelivery[]> {
    const short = ({ sha }: MergedDelivery) => sha.slice(0, COMMIT_LENGTH)
    const past = deliveries.filter(({ pr }) => pr.repo !== repository)
    if (past.length === 0) return [...deliveries]
    const diffs = compared?.filter(({ state }) => state === "ok") ?? (await ObservabilityDiff.find({ project: id, state: "ok", added: { $in: past.map(short) } }).select({ added: 1 }).lean<Pick<IObservabilityDiff, "added">[]>())
    const published = new Set(diffs.flatMap(({ added }) => added))
    return deliveries.filter((item) => item.pr.repo === repository || published.has(short(item)))
}

/** Projetos observados que receberam algum merge da tarefa. */
export async function projectsWithDelivery(projects: readonly ObservedProject[], taskId: string): Promise<string[]> {
    const found = await Promise.all(projects.map(async (project) => ((await receivedIn(project, await deliveriesIn(project.repositories, taskId))).length > 0 ? [project.id] : [])))
    return found.flat()
}

export interface TaskRef {
    id: string
    code: string
    title: string
    epicId: string | null
    epicCode: string | null
}

export async function taskRefs(ids: readonly string[]): Promise<Map<string, TaskRef>> {
    const valid = [...new Set(ids)].filter((id) => Types.ObjectId.isValid(id))
    if (valid.length === 0) return new Map()
    const tasks = await DevTask.find({ _id: { $in: valid } }).select({ code: 1, title: 1, epicId: 1 }).lean()
    const epicIds = [...new Set(tasks.flatMap(({ epicId }) => epicId ?? []))]
    const epics = epicIds.length ? await DevTask.find({ _id: { $in: epicIds } }).select({ code: 1 }).lean() : []
    const codes = new Map(epics.map((epic) => [String(epic._id), epic.code]))
    return new Map(tasks.map((task) => [String(task._id), { id: String(task._id), code: task.code, title: task.title, epicId: task.epicId ?? null, epicCode: (task.epicId && codes.get(task.epicId)) || null }]))
}

/** Versões de um projeto num ambiente e o que se sabe sobre as entregas de cada uma. */
export class ReleaseHistory {
    private constructor(
        private readonly releases: readonly IObservabilityRelease[],
        readonly spans: readonly ReleaseSpan[],
        private readonly diffs: ReadonlyMap<string, IObservabilityDiff>,
        private readonly deliveries: readonly MergedDelivery[],
        private readonly tasks: ReadonlyMap<string, TaskRef>,
        /** Período do acesso: as versões de fora dele não são devolvidas. */
        private readonly range: ReadWindow | null = null,
        /** Todas as comparações do projeto, ou nulo quando não foram lidas. */
        private readonly compared: readonly IObservabilityDiff[] | null = null,
    ) {}

    static async load(observed: ObservedProject, environment: ObservabilityEnvironment, now = Date.now(), range: ReadWindow | null = null): Promise<ReleaseHistory> {
        const project = observed.id
        const releases = await ObservabilityRelease.find({ project, environment }).lean<IObservabilityRelease[]>()
        const spans = releaseSpans(releases.map(({ releaseId, commit, starts }) => ({ id: releaseId, commit, starts })), now)
        // Só a produção tem trocas conferidas: a prévia roda código que ainda não foi mergeado.
        const [diffs, deliveries] = await Promise.all([environment === "production" ? ObservabilityDiff.find({ project }).lean<IObservabilityDiff[]>() : [], spans.length > 0 ? deliveriesIn(observed.repositories) : []])
        const known = new Map(diffs.map((diff) => [diff._id.slice(project.length + 1), diff]))
        return new ReleaseHistory(releases, spans, known, deliveries, await taskRefs(deliveries.map(({ taskId }) => taskId)), range, environment === "production" ? diffs : null)
    }

    private inRange({ startAt, endAt }: ReleaseSpan): boolean {
        return !this.range || (endAt > this.range.from && startAt < this.range.to)
    }

    /** Só a versão no ar (no fim do período, quando o acesso tem um), sem as entregas. */
    static async current(project: string, environment: ObservabilityEnvironment, now = Date.now(), range: ReadWindow | null = null): Promise<ReleaseDto | null> {
        const releases = await ObservabilityRelease.find({ project, environment }).lean<IObservabilityRelease[]>()
        const spans = releaseSpans(releases.map(({ releaseId, commit, starts }) => ({ id: releaseId, commit, starts })), now)
        return new ReleaseHistory(releases, spans, new Map(), [], new Map(), range).current
    }

    get list(): ReleaseDto[] {
        const spans = this.spans.filter((span) => this.inRange(span))
        const current = spans.at(-1)?.id
        const { from, to } = this.range ?? { from: -Infinity, to: Infinity }
        return this.releases
            .filter(({ releaseId }) => !this.range || spans.some(({ id }) => id === releaseId))
            .map((release) => ({
                id: release.releaseId,
                label: releaseName({ version: release.version, commit: release.commit, id: release.releaseId }),
                version: release.version,
                commit: release.commit,
                startedAt: release.starts.map((at) => new Date(at)).filter((at) => at.getTime() >= from && at.getTime() < to).map((at) => at.toISOString()).sort(),
                current: release.releaseId === current,
            }))
            .sort((a, b) => (b.startedAt.at(-1) ?? "").localeCompare(a.startedAt.at(-1) ?? ""))
    }

    get current(): ReleaseDto | null {
        return this.list.find(({ current }) => current) ?? null
    }

    label(releaseId: string | null): string | null {
        return this.list.find(({ id }) => id === releaseId)?.label ?? releaseId
    }

    /** Versão no ar no instante. */
    at(time: number): string | null {
        return this.spans.find(({ startAt, endAt }) => time >= startAt && time < endAt)?.id ?? null
    }

    private diffOf(index: number): { diff: IObservabilityDiff | null; same: boolean } {
        const { commit } = this.spans[index]
        const base = this.spans[index - 1]?.commit ?? null
        if (!commit) return { diff: null, same: false }
        return { diff: this.diffs.get(commitPair(base, commit)) ?? null, same: base !== null && base === commit }
    }

    private resolve(shas: readonly string[]): DeliveryDto[] {
        const found = this.deliveries.filter(({ sha }) => shas.some((item) => sameCommit(item, sha)))
        return found.flatMap(({ taskId, pr }) => {
            const task = this.tasks.get(taskId)
            return task ? [{ taskId, code: task.code, title: task.title, epicId: task.epicId, epicCode: task.epicCode, pr }] : []
        })
    }

    /** Trocas de versão que começaram no período, da mais recente para a mais antiga. */
    changes(from: number, to: number): ReleaseChangeDto[] {
        const releases = new Map(this.list.map((release) => [release.id, release]))
        return this.spans
            .flatMap((span, index): ReleaseChangeDto[] => {
                const release = releases.get(span.id)
                if (!release || span.startAt < from || span.startAt >= to) return []
                const { diff, same } = this.diffOf(index)
                const base = { release, at: new Date(span.startAt).toISOString(), previousId: this.spans[index - 1]?.id ?? null }
                if (index === 0) return [{ ...base, state: "baseline", message: "Primeira versão conhecida: não há anterior para comparar.", rollback: false, added: [], removed: [] }]
                if (!same && diff?.state !== "ok") return [{ ...base, state: "unchecked", message: diff?.message ?? "Os commits desta troca ainda não foram conferidos no GitHub.", rollback: false, added: [], removed: [] }]
                const added = diff?.added ?? []
                const removed = diff?.removed ?? []
                return [{ ...base, state: "ok", message: diff?.truncated ? "Troca muito grande: a lista de entregas pode estar incompleta." : null, rollback: removed.length > 0 && added.length === 0, added: this.resolve(added), removed: this.resolve(removed) }]
            })
            .reverse()
    }

    /** Entregas e a versão que trouxe cada uma. A primeira versão conhecida não entra: não se sabe quando elas chegaram. */
    brought(): { taskId: string; releaseId: string }[] {
        return this.spans.flatMap((span, index) => {
            const { diff } = this.diffOf(index)
            return index > 0 && this.inRange(span) && diff?.state === "ok" ? this.resolve(diff.added).map(({ taskId }) => ({ taskId, releaseId: span.id })) : []
        })
    }

    /** Versões em que a entrega esteve no ar. */
    releasesOf(taskId: string): { ids: string[]; startedAt: Map<string, string>; state: DeliveriesState } {
        const diffs = new Map<string, CommitDiff>([...this.diffs].filter(([, diff]) => diff.state === "ok"))
        const truncated = [...this.diffs.values()].some((diff) => diff.truncated)
        const own = this.deliveries.filter((item) => item.taskId === taskId)
        const found = own.map(({ sha }) => spansWithCommit(this.spans, diffs, sha))
        const spans = found.flatMap((item) => item.spans).filter((span) => this.inRange(span))
        const startedAt = new Map<string, string>()
        for (const span of [...spans].sort((a, b) => b.startAt - a.startAt)) startedAt.set(span.id, new Date(span.startAt).toISOString())
        const unchecked = own.length === 0 || found.some((item) => item.unchecked) || (spans.length === 0 && truncated)
        return { ids: [...startedAt.keys()], startedAt, state: unchecked ? "unchecked" : "ok" }
    }

    /** Tarefas com entrega no projeto. Só os filtros usam: as outras leituras não pagam por esta conferência. */
    async deliveredTasks(observed: ObservedProject): Promise<TaskRef[]> {
        const received = new Set((await receivedIn(observed, this.deliveries, this.compared)).map(({ taskId }) => taskId))
        return [...this.tasks.values()].filter(({ id }) => received.has(id))
    }
}
