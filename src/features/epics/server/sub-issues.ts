import { DomainError } from "@/lib/api/route"
import { dbConnect } from "@/lib/db"
import { DevTask } from "@/lib/db/models/DevTask"
import { TaskDependency } from "@/lib/db/models/Epic"
import { Project } from "@/lib/db/models/Project"
import { toGithubDomainError } from "@/features/github/server/errors"
import { getBoard } from "@/features/tasks/server/columns"
import { EPIC_ERROR } from "../constants"
import { candidateKey } from "../conversion"
import { issueRefKey, taskKey, type IssueKeyRef } from "../keys"
import type { ConversionCandidateDto, ConversionDependencyDto, SubIssuesDto } from "../types"
import { epicCodesOf } from "./conversion-preview"
import { taskIdsByIssue } from "./dependencies"
import { toTaskRef } from "./gate"
import { readIssueRelations, type IssueRelations } from "./github-relations"
import { loadNodeStates, type LeanTask } from "./states"

const label = (issue: IssueKeyRef) => `${issue.repo}#${issue.number}`

/**
 * Sub-issues de uma issue, prontas para escolher no assistente de criação: a tarefa que cada uma já tem no Opex, o épico
 * atual, os bloqueios conhecidos e o que impede a escolha. Só leitura.
 */
export async function discoverSubIssues(ref: IssueKeyRef): Promise<SubIssuesDto> {
    await dbConnect()
    const parent = (await readIssueRelations([ref]).catch(toGithubDomainError)).get(issueRefKey(ref))
    if (!parent) throw new DomainError(404, `Issue ${label(ref)} não encontrada (ou o token não tem acesso)`, EPIC_ERROR.childInvalid)
    const relations: Map<string, IssueRelations> = parent.subIssues.length ? await readIssueRelations(parent.subIssues).catch(toGithubDomainError) : new Map()

    const taskByIssue = await taskIdsByIssue([parent, ...parent.subIssues, ...[...relations.values()].flatMap((item) => item.blockedBy)])
    const [found, projects, board] = await Promise.all([taskByIssue.size ? DevTask.find({ _id: { $in: [...new Set(taskByIssue.values())] } }).lean() : [], Project.find({}).lean(), getBoard()])
    const tasks = new Map(found.map((task) => [String(task._id), task as LeanTask]))
    const projectById = new Map(projects.map((project) => [String(project._id), project]))
    const projectByRepo = new Map(projects.map((project) => [project.repo.toLowerCase(), project]))
    const columnNames = new Map(board.columns.map((column) => [column.key, column.name]))
    const taskOf = (issue: IssueKeyRef) => tasks.get(taskByIssue.get(issueRefKey(issue)) ?? "") ?? null
    const nodeOf = (issue: IssueKeyRef) => {
        const task = taskOf(issue)
        return task ? taskKey(String(task._id)) : issueRefKey(issue)
    }

    const nodes = new Set(parent.subIssues.map(nodeOf))
    const childTasks = parent.subIssues.flatMap((issue) => taskOf(issue) ?? [])
    const [states, epicCodes, stored] = await Promise.all([
        loadNodeStates([...nodes]),
        epicCodesOf(childTasks.flatMap((task) => task.epicId ?? [])),
        childTasks.length ? TaskDependency.find({ taskId: { $in: childTasks.map((task) => String(task._id)) } }).sort({ createdAt: 1 }).lean() : [],
    ])

    const candidates = parent.subIssues.map((issue): ConversionCandidateDto => {
        const node = nodeOf(issue)
        const task = taskOf(issue)
        const project = task ? projectById.get(task.projectId) : projectByRepo.get(issue.repo)
        const currentEpic = task?.epicId ? { id: task.epicId, code: epicCodes.get(task.epicId) ?? "outro épico" } : null
        const conflict = task?.kind === "epic" ? "Já é um épico" : !task && !project ? "O repositório não está vinculado a um projeto do Opex" : null
        const dependencies = new Map<string, ConversionDependencyDto>()
        const depend = (blocker: string, name: string, source: ConversionDependencyDto["sources"][number]) => {
            if (blocker === node) return
            const current = dependencies.get(blocker)
            if (current) current.sources = [...new Set([...current.sources, source])]
            else dependencies.set(blocker, { blocker: nodes.has(blocker) ? `item:${candidateKey(blocker)}` : blocker, label: name, sources: [source] })
        }
        if (task) for (const item of stored) if (item.taskId === String(task._id)) depend(item.blockerKey, item.blockerLabel, "opex")
        for (const blocker of relations.get(issueRefKey(issue))?.blockedBy ?? []) depend(nodeOf(blocker), taskOf(blocker)?.code ?? label(blocker), "github")
        return {
            key: candidateKey(node),
            task: task ? toTaskRef(task) : null,
            issue: { repo: issue.repo, number: issue.number, url: issue.url, title: issue.title },
            title: task?.title ?? issue.title,
            projectName: project?.name ?? null,
            columnName: task ? (columnNames.get(task.columnId) ?? null) : null,
            concluded: task ? (states.get(node)?.concluded ?? false) : issue.state === "closed",
            alias: null,
            origins: ["sub_issue"],
            selected: !conflict && !currentEpic,
            currentEpic,
            conflict,
            dependencies: [...dependencies.values()],
            unresolved: [],
            githubParent: currentEpic ? null : label(parent),
        }
    })

    const warnings: string[] = []
    if (!parent.complete.subIssues) warnings.push("O GitHub não devolveu todas as sub-issues desta issue: a lista pode estar incompleta")
    const unread = parent.subIssues.filter((issue) => !relations.get(issueRefKey(issue))?.complete.blockedBy)
    if (unread.length) warnings.push(`Não deu para ler os bloqueios de ${unread.map(label).join(", ")}: confira as dependências`)
    const own = taskOf(parent)
    if (own) warnings.push(own.kind === "epic" ? `Esta issue já é o épico ${own.code} no Opex` : `Esta issue já é a tarefa ${own.code} no Opex: para ela virar a principal, use "Converter em épico" na página da tarefa`)
    return { issue: { repo: parent.repo, number: parent.number, url: parent.url, title: parent.title }, candidates, warnings }
}
