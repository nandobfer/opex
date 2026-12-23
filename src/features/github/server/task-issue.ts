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
import { reverseLabels } from "../logic"
import { toGithubDomainError } from "./errors"
import { createIssueLink } from "./issue-links"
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

/** Issues do repositório com o mesmo título criadas a partir de `since`: a criação cuja resposta se perdeu. */
export async function findCreatedIssues(repo: string, title: string, since: Date): Promise<RawIssue[]> {
    const from = since.getTime() - 60_000
    const recent = await githubRequest<(RawIssue & { title: string; created_at: string; pull_request?: unknown })[]>(`/repos/${repo}/issues?state=all&sort=created&direction=desc&per_page=100`, { label: `issues recentes de ${repo}` }).catch(toGithubDomainError)
    return (recent ?? []).filter((issue) => !issue.pull_request && issue.title.trim() === title.trim() && new Date(issue.created_at).getTime() >= from)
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
    const issue = options.issue ?? (await createGithubIssue(project.repo, { title: input.title, body: input.description?.trim() || "", labels }))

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
