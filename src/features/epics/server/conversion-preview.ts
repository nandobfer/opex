import { DomainError } from "@/lib/api/route"
import { dbConnect } from "@/lib/db"
import { DevTask } from "@/lib/db/models/DevTask"
import { TaskDependency } from "@/lib/db/models/Epic"
import { GithubIssueLink } from "@/lib/db/models/Github"
import { Project } from "@/lib/db/models/Project"
import { DEFAULT_COLUMN_COLOR } from "@/lib/colors"
import { errorMessage } from "@/features/github/server/errors"
import { getBoard } from "@/features/tasks/server/columns"
import { DEFAULT_EPIC_ICON, DEPENDENCY_REASONS, EPIC_COLUMN_NAME_MAX } from "../constants"
import { blockerNode, candidateKey, conversionPlan, isStrongOrigin, suggestColumnName } from "../conversion"
import { declaresEpic, mentionedRefs, parseDependsOn, parseIndexTables, type IndexDependencies, type IndexEntry, type TextRef } from "../index-parser"
import { issueRefKey, parseBlockerKey, taskKey, type IssueKeyRef } from "../keys"
import type { ConversionCandidateDto, ConversionDependencyDto, ConversionOrigin, ConversionPreviewDto } from "../types"
import { columnConflicts, rootProblems } from "./convert"
import { taskIdsByIssue } from "./dependencies"
import { refreshDeliveries } from "./deliveries"
import { toTaskRef } from "./gate"
import { readIssueRelations, type IssueRelations } from "./github-relations"
import { checkEpicPlan } from "./plan"
import { loadNodeStates, type LeanTask } from "./states"

/**
 * Prévia da conversão: reúne as candidatas de todas as origens, com as dependências que cada fonte conhece. Não muda
 * tarefa, coluna nem issue (só atualiza o cache das entregas, para dizer o que ficará bloqueado).
 */

type DependencySource = ConversionDependencyDto["sources"][number]

/** Candidatas fracas (bloqueio, citação, coluna) mostradas no máximo. */
const MAX_WEAK = 60

/** Tarefas e issues citadas, resolvidas para o nó real (`task:<id>` ou `issue:<repo>#<n>`). */
class NodeResolver {
    readonly tasks = new Map<string, LeanTask>()
    readonly issueOf = new Map<string, IssueKeyRef & { url: string }>()
    private readonly byCode = new Map<string, string>()
    private readonly byIssue = new Map<string, string>()

    async addTasks(tasks: readonly LeanTask[]): Promise<void> {
        const fresh = tasks.filter((task) => !this.tasks.has(String(task._id)))
        if (!fresh.length) return
        for (const task of fresh) {
            this.tasks.set(String(task._id), task)
            this.byCode.set(task.code.toUpperCase(), String(task._id))
        }
        for (const link of await GithubIssueLink.find({ taskId: { $in: fresh.map((task) => String(task._id)) } }).sort({ createdAt: 1 }).lean()) {
            this.issueOf.set(link.taskId, { repo: link.repo.toLowerCase(), number: link.number, url: link.url })
            this.byIssue.set(issueRefKey(link), link.taskId)
        }
    }

    async load(refs: readonly TextRef[], ids: readonly string[] = []): Promise<void> {
        const codes = [...new Set(refs.flatMap((ref) => (ref.code && !this.byCode.has(ref.code) ? [ref.code] : [])))]
        const issues = refs.flatMap((ref) => (ref.issue && !this.byIssue.has(issueRefKey(ref.issue)) ? [ref.issue] : []))
        const wanted = new Set([...ids, ...refs.flatMap((ref) => (ref.taskId ? [ref.taskId] : [])), ...(await taskIdsByIssue(issues)).values()])
        const missing = [...wanted].filter((id) => !this.tasks.has(id))
        const found = await Promise.all([missing.length ? DevTask.find({ _id: { $in: missing } }).lean() : [], codes.length ? DevTask.find({ code: { $in: codes } }).lean() : []])
        await this.addTasks(found.flat() as LeanTask[])
    }

    issueNode(issue: IssueKeyRef): string {
        const taskId = this.byIssue.get(issueRefKey(issue))
        return taskId ? taskKey(taskId) : issueRefKey(issue)
    }

    node(ref: TextRef): string | null {
        if (ref.taskId && this.tasks.has(ref.taskId)) return taskKey(ref.taskId)
        const byCode = ref.code ? this.byCode.get(ref.code) : undefined
        if (byCode) return taskKey(byCode)
        return ref.issue ? this.issueNode(ref.issue) : null
    }

    task(node: string): LeanTask | null {
        return node.startsWith("task:") ? (this.tasks.get(node.slice(5)) ?? null) : null
    }

    issue(node: string): (IssueKeyRef & { url: string }) | null {
        const ref = parseBlockerKey(node)
        if (ref?.kind === "task") return this.issueOf.get(ref.id) ?? null
        return ref?.kind === "issue" ? { repo: ref.repo, number: ref.number, url: `https://github.com/${ref.repo}/issues/${ref.number}` } : null
    }

    label(node: string): string {
        return this.task(node)?.code ?? node.replace(/^(issue|task|deleted):/, "")
    }
}

const issueRef = (issue: IssueKeyRef): TextRef => ({ code: null, taskId: null, issue: { repo: issue.repo.toLowerCase(), number: issue.number } })

export async function previewConversion(taskId: string): Promise<ConversionPreviewDto> {
    await dbConnect()
    const root = (/^[a-f0-9]{24}$/i.test(taskId) ? await DevTask.findById(taskId).lean() : null) as LeanTask | null
    if (!root) throw new DomainError(404, "Tarefa não encontrada", "TASK_NOT_FOUND")
    const rootNode = taskKey(String(root._id))
    const [projects, board, conflicts, problems] = await Promise.all([Project.find({}).lean(), getBoard(), columnConflicts(String(root._id)), rootProblems(root)])
    const projectById = new Map(projects.map((project) => [String(project._id), project]))
    const projectByRepo = new Map(projects.map((project) => [project.repo.toLowerCase(), project]))
    const columnNames = new Map(board.columns.map((column) => [column.key, column.name]))
    const project = projectById.get(root.projectId) ?? null
    const warnings: string[] = []

    const nodes = new NodeResolver()
    await nodes.addTasks([root])
    const rootIssue = nodes.issue(rootNode)
    const rootRepo = rootIssue?.repo ?? project?.repo ?? null
    const relations = new Map<string, IssueRelations>()
    let githubError: string | null = null
    const readRelations = async (refs: readonly IssueKeyRef[]) => {
        const unread = refs.filter((ref) => !relations.has(issueRefKey(ref)))
        if (githubError || !unread.length) return
        try {
            for (const [key, value] of await readIssueRelations(unread)) relations.set(key, value)
        } catch (error) {
            githubError = errorMessage(error)
        }
    }
    if (rootIssue) await readRelations([rootIssue])
    const rootRelations = rootIssue ? relations.get(issueRefKey(rootIssue)) : undefined

    // Origens, da mais forte para a mais fraca.
    const text = root.description ?? ""
    const entries = parseIndexTables(text, rootRepo)
    const mentions = mentionedRefs(text, rootRepo)
    const subIssues = (rootRelations?.subIssues ?? []).map(issueRef)
    const identity = { taskId: String(root._id), code: root.code, issue: rootIssue ? { repo: rootIssue.repo, number: rootIssue.number } : null }
    const declaring = ((await DevTask.find({ description: /[ée]pico/i, _id: { $ne: root._id } }).lean()) as LeanTask[]).filter((task) => declaresEpic(task.description ?? "", projectById.get(task.projectId)?.repo ?? null, identity))
    const ownLinks = await TaskDependency.find({ $or: [{ taskId: String(root._id) }, { blockerKey: rootNode }] }).lean()
    const sameColumn = conflicts.has(root.columnId) ? [] : ((await DevTask.find({ columnId: root.columnId, archived: { $ne: true }, _id: { $ne: root._id } }).sort({ order: 1 }).limit(MAX_WEAK).lean()) as LeanTask[])
    await nodes.addTasks([...declaring, ...sameColumn])
    await nodes.load([...entries.flatMap((entry) => [...entry.refs, ...entry.dependencies.refs]), ...mentions, ...subIssues, ...(rootRelations?.blockedBy ?? []).map(issueRef)], ownLinks.map((item) => item.taskId))

    const origins = new Map<string, Set<ConversionOrigin>>()
    const addOrigin = (node: string | null, origin: ConversionOrigin) => {
        if (node && node !== rootNode && !node.startsWith("deleted:")) origins.set(node, (origins.get(node) ?? new Set<ConversionOrigin>()).add(origin))
    }
    const entryByNode = new Map<string, IndexEntry>()
    const nodeByAlias = new Map<string, string>()
    for (const entry of entries) {
        const resolved = entry.refs.map((ref) => nodes.node(ref)).filter((node): node is string => node !== null)
        const node = resolved.find((item) => item.startsWith("task:")) ?? resolved[0]
        if (!node) {
            warnings.push(`O índice cita ${entry.alias ? `${entry.alias} ` : ""}${entry.refs[0]?.code ?? entry.title}, que não foi encontrada no Opex`)
            continue
        }
        if (entry.alias && !nodeByAlias.has(entry.alias)) nodeByAlias.set(entry.alias, node)
        if (!entryByNode.has(node)) entryByNode.set(node, entry)
        addOrigin(node, "index")
    }
    for (const ref of subIssues) addOrigin(nodes.node(ref), "sub_issue")
    for (const task of declaring) addOrigin(taskKey(String(task._id)), "declares")
    const strong = new Set(origins.keys())
    for (const issue of rootRelations?.blockedBy ?? []) addOrigin(nodes.issueNode(issue), "blocking")
    for (const item of ownLinks) addOrigin(item.blockerKey === rootNode ? taskKey(item.taskId) : item.blockerKey, "blocking")
    for (const ref of mentions) addOrigin(nodes.node(ref), "mention")
    for (const task of sameColumn) addOrigin(taskKey(String(task._id)), "column")

    const weak = [...origins.keys()].filter((node) => !strong.has(node))
    if (weak.length > MAX_WEAK) for (const node of weak.slice(MAX_WEAK)) origins.delete(node)
    await nodes.load([], [...origins.keys()].filter((node) => node.startsWith("task:")).map((node) => node.slice(5)))
    await readRelations([...origins.keys()].flatMap((node) => nodes.issue(node) ?? []))
    // Issue citada que não existe (ou é um PR) não vira candidata.
    for (const node of [...origins.keys()]) if ((node.startsWith("task:") && !nodes.task(node)) || (node.startsWith("issue:") && !githubError && !relations.has(node))) origins.delete(node)

    // Dependências de cada candidata, por fonte.
    const candidateNodes = [...origins.keys()]
    const candidateIds = candidateNodes.filter((node) => node.startsWith("task:")).map((node) => node.slice(5))
    const stored = candidateIds.length ? await TaskDependency.find({ taskId: { $in: candidateIds } }).sort({ createdAt: 1 }).lean() : []
    const written = new Map(
        candidateNodes.map((node): [string, IndexDependencies | null] => {
            const task = nodes.task(node)
            return [node, task ? parseDependsOn(task.description ?? "", projectById.get(task.projectId)?.repo ?? null) : null]
        }),
    )
    await nodes.load(
        [...[...written.values()].flatMap((item) => item?.refs ?? []), ...candidateNodes.flatMap((node) => relationsOf(node)?.blockedBy.map(issueRef) ?? [])],
        stored.flatMap((item) => (item.blockerTaskId ? [item.blockerTaskId] : [])),
    )
    function relationsOf(node: string): IssueRelations | undefined {
        const issue = nodes.issue(node)
        return issue ? relations.get(issueRefKey(issue)) : undefined
    }

    const states = await loadNodeStates(candidateNodes)
    const epicCodes = await epicCodesOf(candidateNodes.flatMap((node) => nodes.task(node)?.epicId ?? []))
    const ignoredRoot: string[] = []

    const candidates = candidateNodes.map((node): ConversionCandidateDto => {
        const task = nodes.task(node)
        const issue = nodes.issue(node)
        const related = relationsOf(node)
        const own = [...origins.get(node)!]
        const unresolved = new Set<string>()
        const dependencies = new Map<string, Set<DependencySource>>()
        let dependsOnRoot = false
        const depend = (blocker: string | null, source: DependencySource, raw: string) => {
            if (!blocker) unresolved.add(raw)
            else if (blocker === rootNode) {
                if (source === "opex") dependsOnRoot = true
                else ignoredRoot.push(nodes.label(node))
            } else if (blocker !== node) dependencies.set(blocker, (dependencies.get(blocker) ?? new Set<DependencySource>()).add(source))
        }
        for (const item of stored) if (taskKey(item.taskId) === node) depend(item.blockerKey, "opex", item.blockerLabel)
        for (const blocker of related?.blockedBy ?? []) depend(nodes.issueNode(blocker), "github", `${blocker.repo}#${blocker.number}`)
        for (const [read, source] of [
            [entryByNode.get(node)?.dependencies, "index"],
            [written.get(node), "text"],
        ] as const) {
            for (const ref of read?.refs ?? []) depend(nodes.node(ref), source, ref.code ?? (ref.issue ? `${ref.issue.repo}#${ref.issue.number}` : (ref.taskId ?? "")))
            for (const alias of read?.aliases ?? []) depend(nodeByAlias.get(alias) ?? null, source, alias)
            for (const phrase of read?.unresolved ?? []) unresolved.add(phrase)
        }
        const state = states.get(node)
        const repoProject = issue ? projectByRepo.get(issue.repo) : undefined
        const conflict = task?.kind === "epic" ? "Já é um épico" : dependsOnRoot ? `Depende de ${root.code}, que será a tarefa principal: remova essa dependência antes` : !task && !repoProject ? "O repositório não está vinculado a um projeto do Opex" : null
        const currentEpic = task?.epicId ? { id: task.epicId, code: epicCodes.get(task.epicId) ?? "outro épico" } : null
        return {
            key: candidateKey(node),
            task: task ? toTaskRef(task) : null,
            issue: issue ? { repo: issue.repo, number: issue.number, url: related?.url ?? issue.url, title: related?.title ?? task?.title ?? entryByNode.get(node)?.title ?? "" } : null,
            title: task?.title ?? related?.title ?? entryByNode.get(node)?.title ?? nodes.label(node),
            projectName: (task ? projectById.get(task.projectId)?.name : repoProject?.name) ?? null,
            columnName: task ? (columnNames.get(task.columnId) ?? null) : null,
            concluded: task ? (state?.concluded ?? false) : related?.state === "closed",
            alias: entryByNode.get(node)?.alias ?? null,
            origins: own,
            selected: isStrongOrigin(own) && !conflict && !currentEpic,
            currentEpic,
            conflict,
            dependencies: [...dependencies].map(([blocker, sources]) => ({ blocker: origins.has(blocker) ? `item:${candidateKey(blocker)}` : blocker, label: nodes.label(blocker), sources: [...sources] })),
            unresolved: [...unresolved],
        }
    })

    if (githubError) warnings.push(`O GitHub não respondeu: sub-issues e bloqueios formais podem estar faltando (${githubError})`)
    if (ignoredRoot.length) warnings.push(`${[...new Set(ignoredRoot)].join(", ")}: a dependência da própria tarefa principal foi ignorada (um épico não bloqueia as próprias tarefas)`)

    const selected = candidates.filter((candidate) => candidate.selected)
    const issueClosed = rootRelations?.state === "closed"
    const concluded = selected.length > 0 && selected.every((candidate) => candidate.concluded) && (issueClosed || (Boolean(project?.closedColumnKey) && project?.closedColumnKey === root.columnId))
    if (issueClosed && !concluded) warnings.push("A issue da tarefa principal está fechada no GitHub: com o épico ativo, ela aparecerá como divergência para decidir")

    // A coluna da raiz só é a do épico quando não há nada de fora nela.
    const members = new Set([rootNode, ...selected.flatMap((candidate) => (candidate.task ? [taskKey(candidate.task.id)] : []))])
    const ownColumn = !conflicts.has(root.columnId) && sameColumn.length > 0 && sameColumn.every((task) => members.has(taskKey(String(task._id)))) ? board.columns.find((column) => column.key === root.columnId) : undefined
    const preview: ConversionPreviewDto = {
        task: toTaskRef(root),
        issue: rootIssue ? { repo: rootIssue.repo, number: rootIssue.number, url: rootIssue.url, title: rootRelations?.title ?? root.title } : null,
        projectId: root.projectId,
        projectName: project?.name ?? null,
        suggestion: {
            color: ownColumn?.color ?? DEFAULT_COLUMN_COLOR,
            icon: ownColumn?.icon ?? DEFAULT_EPIC_ICON,
            columnName: (ownColumn?.name ?? suggestColumnName(root.title)).slice(0, EPIC_COLUMN_NAME_MAX),
            column: ownColumn ? { mode: "existing", key: ownColumn.key } : concluded ? { mode: "none" } : { mode: "new" },
            concluded,
        },
        columns: board.columns.map((column) => ({ key: column.key, name: column.name, conflict: conflicts.get(column.key) ?? null })),
        candidates,
        blockers: await blockerStates(candidates),
        problems,
        warnings,
    }
    try {
        await checkEpicPlan(rootNode, root.code, conversionPlan(preview))
    } catch (error) {
        if (!(error instanceof DomainError)) throw error
        warnings.push(`Ajuste a seleção sugerida: ${error.message}`)
    }
    return preview
}

export async function epicCodesOf(ids: readonly string[]): Promise<Map<string, string>> {
    if (!ids.length) return new Map()
    return new Map((await DevTask.find({ _id: { $in: [...new Set(ids)] } }).select({ code: 1 }).lean()).map((task) => [String(task._id), task.code]))
}

/** Situação de cada bloqueadora citada, consultando no GitHub só o que ainda não tem merge comprovado. */
async function blockerStates(candidates: readonly ConversionCandidateDto[]): Promise<ConversionPreviewDto["blockers"]> {
    const open = candidates.filter((candidate) => !candidate.concluded)
    const keys = [...new Set(candidates.flatMap((candidate) => candidate.dependencies.map((item) => blockerNode(item.blocker, candidates))))]
    const needed = new Set(open.flatMap((candidate) => candidate.dependencies.map((item) => blockerNode(item.blocker, candidates))))
    const before = await loadNodeStates(keys)
    const unproven = keys.filter((key) => needed.has(key) && !before.get(key)?.proof.delivered)
    if (unproven.length) await refreshDeliveries(unproven)
    const states = unproven.length ? await loadNodeStates(keys) : before
    return Object.fromEntries(
        keys.map((key) => {
            const proof = states.get(key)?.proof
            return [key, proof?.delivered ? { satisfied: true, message: null } : { satisfied: false, message: proof?.message ?? DEPENDENCY_REASONS.deleted }]
        }),
    )
}
