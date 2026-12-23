import { DomainError } from "@/lib/api/route"
import { dbConnect } from "@/lib/db"
import { runAfterResponse } from "@/lib/after-response"
import { Project } from "@/lib/db/models/Project"
import { assertColumn, assertPluginTargetNotArchived, createTask, type CreateTaskOptions } from "@/features/tasks/server/service"
import { resolvePluginTarget } from "@/features/tasks/plugin-target"
import type { CreateTaskInput } from "@/features/tasks/schemas"
import type { TaskDto } from "@/features/tasks/types"
import { assertAttachmentsLinkable, linkAttachmentsToTask } from "@/features/tasks/attachments/server/service"
import type { AttachmentActor } from "@/features/tasks/attachments/server/actor"
import { githubRequest } from "../client"
import { issueTaskMarker, NO_TASK_MARKER, reservedTaskOfIssue, reverseLabels, taskDescriptionFromIssue } from "../logic"
import { toGithubDomainError } from "./errors"
import { createIssueLink } from "./issue-links"
import { CLOCK_SLACK_MS, originalMarks } from "./issue-marks"
import { getMapping } from "./mappings"

/**
 * Criação de tarefa com issue no GitHub (SOMENTE servidor). O GitHub é chamado ANTES de persistir:
 * se a issue não for criada, **nenhuma tarefa é criada** (erro bloqueante). O vínculo já nasce com a
 * marca d'água (`issueUpdatedAt`) da sincronização bidirecional.
 */

type IssueState = "open" | "closed"

export interface RawIssue {
    number: number
    html_url: string
    state: IssueState
    state_reason?: string | null
    updated_at: string
}

async function createGithubIssue(repo: string, body: { title: string; body: string; labels: string[] }): Promise<RawIssue> {
    try {
        return await githubRequest<RawIssue>(`/repos/${repo}/issues`, { method: "POST", body, label: `criar issue em ${repo}` })
    } catch (error) {
        toGithubDomainError(error)
    }
}

const PAGE = 100
const MAX_PAGES = 10

type ListedIssue = RawIssue & { body: string | null; created_at: string; pull_request?: unknown }

export interface ReservedIssue extends RawIssue {
    /** Descrição atual, quando alguém a editou no GitHub e a marca saiu dela. */
    editedDescription?: string
}

/**
 * Issue que uma tentativa anterior criou para a tarefa reservada e cuja resposta se perdeu. É achada só pela marca gravada
 * nela (título e horário não provam a autoria): na descrição atual ou, se alguém a editou, na versão original.
 */
export async function findReservedIssue(repo: string, taskId: string, since: Date): Promise<ReservedIssue | null> {
    // Só limita até onde procurar.
    const from = since.getTime() - CLOCK_SLACK_MS
    const unmarked = new Map<number, ListedIssue>()
    for (let page = 1; page <= MAX_PAGES; page++) {
        const issues = (await githubRequest<ListedIssue[]>(`/repos/${repo}/issues?state=all&sort=created&direction=desc&per_page=${PAGE}&page=${page}`, { label: `issues recentes de ${repo}` }).catch(toGithubDomainError)) ?? []
        const found = issues.find((issue) => !issue.pull_request && reservedTaskOfIssue(issue.body) === taskId)
        if (found) return found
        for (const issue of issues) if (!issue.pull_request && !reservedTaskOfIssue(issue.body) && new Date(issue.created_at).getTime() >= from) unmarked.set(issue.number, issue)
        if (issues.length < PAGE || new Date(issues.at(-1)!.created_at).getTime() < from) break
    }
    const marks = await originalMarks(repo, [...unmarked.keys()]).catch(toGithubDomainError)
    for (const [number, mark] of marks) {
        const issue = unmarked.get(number)!
        if (mark.taskId === taskId) return { ...issue, editedDescription: taskDescriptionFromIssue(issue.body) }
    }
    // Criar outra aqui poderia duplicar a issue: a decisão fica com a pessoa.
    const unknown = [...marks].filter(([, mark]) => mark.unknown).map(([number]) => `#${number}`)
    if (unknown.length) throw new DomainError(409, `Não dá para saber se ${unknown.join(", ")} de ${repo} já é a issue deste item: a versão original da descrição foi apagada. Se for, acrescente ${issueTaskMarker(taskId)} à descrição dela; se não for, acrescente ${NO_TASK_MARKER}. Depois tente de novo`, "GITHUB_ISSUE_UNCERTAIN")
    return null
}

/**
 * Cria a tarefa e a issue vinculada. Falha do GitHub bloqueia a criação (`DomainError`).
 * `options.attachments` são os anexos enviados no formulário **antes** de a tarefa existir: eles são
 * validados antes da chamada ao GitHub (para não criar a issue e descobrir depois que o anexo é
 * inválido) e vinculados à tarefa recém-criada. Falha no vínculo não desfaz a tarefa: o arquivo
 * continua `ready` e pode ser vinculado de novo pela aba Anexos.
 */
export async function createTaskWithIssue(
    input: CreateTaskInput,
    actorId: string,
    options: Omit<CreateTaskOptions, "actorId"> & { attachments?: { ids: readonly string[]; actor: AttachmentActor }; /** Issue já criada numa tentativa anterior. */ issue?: RawIssue } = {},
): Promise<TaskDto> {
    await dbConnect()
    const project = await Project.findById(input.projectId).lean()
    if (!project) throw new DomainError(400, "Projeto inválido", "PROJECT_NOT_FOUND")
    await assertColumn(input.columnId)

    const attachments = options.attachments
    if (attachments) await assertAttachmentsLinkable(attachments.actor, attachments.ids)
    // Alvo do plugin (OPE-172) conferido antes da issue: um 400 depois dela deixaria uma issue órfã no GitHub.
    await assertPluginTargetNotArchived(resolvePluginTarget(input.taskType ?? null, input.pluginTarget ?? null, options.clientId ?? null))

    const linked = Boolean(input.epicId || input.blockers?.length)
    // Épico e dependências também são conferidos antes da issue, pelo mesmo motivo.
    if (linked) await (await import("@/features/epics/server/task-links")).assertNewTaskLinks({ epicId: input.epicId, blockers: input.blockers })

    const mapping = await getMapping()
    const labels = reverseLabels(input.taskType ?? null, input.priority ?? null, mapping)
    // Com id reservado, a issue leva a marca dele: é como uma nova tentativa a reconhece.
    const body = [input.description?.trim(), options.id ? issueTaskMarker(options.id) : null].filter(Boolean).join("\n\n")
    const issue = options.issue ?? (await createGithubIssue(project.repo, { title: input.title, body, labels }))

    const task = await createTask(input, { actorId, ...options })
    await createIssueLink({
        repo: project.repo,
        number: issue.number,
        url: issue.html_url,
        taskId: task.id,
        taskCode: task.code,
        state: issue.state,
        stateReason: issue.state_reason ?? null,
        issueUpdatedAt: issue.updated_at ? new Date(issue.updated_at) : null,
        origin: "opex",
    })
    if (attachments) await linkAttachmentsToTask(attachments.actor, attachments.ids, task.id)
    // O envio disparado pela criação pode ter rodado antes de a issue estar vinculada.
    if (linked) {
        runAfterResponse("epics-relations", async () => {
            const { pushTaskRelations } = await import("@/features/epics/server/relation-sync")
            await pushTaskRelations(task.id)
        })
    }
    runAfterResponse("task-summary", async () => {
        const { generateTaskSummary } = await import("@/features/ai/server/task-summary")
        await generateTaskSummary(task.id)
    })
    // Tarefas do portal já chegam com as tags do rascunho (não gera de novo).
    if (!options.tags) {
        runAfterResponse("task-tags", async () => {
            const { generateTaskTags } = await import("@/features/ai/server/task-tags")
            await generateTaskTags(task.id)
        })
    }
    return { ...task, issue: { url: issue.html_url, repo: project.repo, number: issue.number, state: issue.state, notice: null } }
}
