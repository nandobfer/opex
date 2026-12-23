import { dbConnect } from "@/lib/db"
import { DevTask } from "@/lib/db/models/DevTask"
import { EpicOperation } from "@/lib/db/models/Epic"
import { Project, type IProject } from "@/lib/db/models/Project"
import { TaskBoardColumn } from "@/lib/db/models/TaskBoard"
import { getIntegrationConfig } from "@/lib/integrations/runtime"
import { integrationDebug } from "@/lib/integrations/server"
import { createTaskFromIssue, deleteTask } from "@/features/tasks/server/service"
import { githubPaginate, githubRequest, githubRequestFull } from "../client"
import { columnForIssueState, mapPriority, issueTaskType, mapTaskType, mentionsIssue, reservedTaskOfIssue, taskDescriptionFromIssue, toIssueLite, type GithubIssueLite } from "../logic"
import type { GithubMappingDto } from "../types"
import { errorMessage } from "./errors"
import { abandonedReservations, completeIssueReservation, createIssueLink, findIssueLink, releaseIssueReservation, renewIssueReservation, reserveIssueLink, updateIssueState } from "./issue-links"
import { CLOCK_SLACK_MS, originalMarks } from "./issue-marks"
import { getMapping } from "./mappings"
import { reconcileTaskIssue } from "./task-sync"
import { publishGithubUpdated } from "./events"

/**
 * Rotina "Sincronizar issues do GitHub" (Integrações › Crons, padrão a cada 2 min). Para cada
 * repositório vinculado:
 * - 1ª execução: importa as issues ABERTAS;
 * - depois: só o que mudou desde a última leitura (`since` + ETag; 304 não gasta limite);
 * - issue vinculada: sincronização bidirecional com last-write-wins (ver `task-sync.ts`) — se a
 *   issue for mais recente que a tarefa, ela é aplicada na tarefa (coluna ↔ aberta/fechada pela
 *   coluna de conclusão); se a tarefa for mais recente, ela é empurrada para a issue;
 * - issue que uma tarefa do projeto já cita (URL, `owner/repo#N` ou `#N`) só ganha o vínculo;
 * - issue nova vira uma tarefa dO Opex na coluna de entrada (ou na de conclusão, se já fechada),
 *   com tipo/prioridade do mapeamento e a descrição verbatim.
 */

interface LinkSyncResult {
    created: number
    linked: number
    updated: number
}

type ProjectDoc = IProject & { _id: unknown }

/** A issue nasceu de uma operação de épico ainda em aberto? Sem a marca na descrição (alguém a editou), vale a do histórico. */
async function belongsToOpenOperation(repo: string, issue: GithubIssueLite): Promise<boolean> {
    const createdAt = issue.createdAt ? new Date(issue.createdAt).getTime() : Date.now()
    const marked = reservedTaskOfIssue(issue.body)
    const open = await EpicOperation.find({ status: { $ne: "done" } }).select({ items: 1, createdAt: 1 }).lean()
    // Folga para a diferença entre os relógios.
    const candidates = open.filter((operation) => new Date(operation.createdAt).getTime() - CLOCK_SLACK_MS <= createdAt)
    if (!candidates.length) return false
    const original = marked ? null : (await originalMarks(repo, [issue.number])).get(issue.number)
    // Sem como saber, a issue espera: importá-la poderia tomar a de um item da operação.
    if (original?.unknown) return true
    const reserved = marked ?? original?.taskId
    return Boolean(reserved && candidates.some((operation) => operation.items.some((item) => item.taskId === reserved)))
}

/** Processa uma issue de um projeto (exportado para testes). */
export async function processIssue(project: ProjectDoc, issue: GithubIssueLite, mapping: GithubMappingDto, result: LinkSyncResult): Promise<void> {
    if (issue.isPullRequest) return
    const existingLink = await findIssueLink(project.repo, issue.number)
    // Importação interrompida (ou em andamento em outro lugar): a reserva decide quem continua.
    if (existingLink?.reservedAt) {
        if ((await createLinkedTask(project, issue, mapping)).created) result.created++
        return
    }
    if (existingLink) {
        // Vinculada: last-write-wins (puxa da issue ou empurra a tarefa).
        const status = await reconcileTaskIssue(project, issue, existingLink, mapping)
        if (status !== "applied" && status !== "pushed" && (await updateIssueState(project.repo, issue.number, issue.state, issue.stateReason))) result.updated++
        return
    }

    // Issue recém-criada por uma operação de épico ainda em aberto: quem a vincula é a própria operação.
    if (await belongsToOpenOperation(project.repo, issue)) return

    // A tarefa principal de um épico cita as issues de todas as filhas no índice: ela nunca captura o vínculo de uma delas.
    const tasks = await DevTask.find({ projectId: String(project._id), kind: { $ne: "epic" } })
        .select({ code: 1, title: 1, description: 1, technicalSpec: 1 })
        .lean()
    const cited = tasks.find((task) => mentionsIssue([task.title, task.description, task.technicalSpec].filter(Boolean).join("\n"), project.repo, issue.number))
    if (cited) {
        await createIssueLink({
            repo: project.repo,
            number: issue.number,
            url: issue.htmlUrl,
            taskId: String(cited._id),
            taskCode: cited.code,
            state: issue.state,
            stateReason: issue.stateReason,
            issueUpdatedAt: issue.updatedAt ? new Date(issue.updatedAt) : null,
            origin: "github",
        })
        result.linked++
        return
    }

    if ((await createLinkedTask(project, issue, mapping)).created) result.created++
}

export interface ImportIssueOptions {
    /** Coluna da issue aberta (padrão: a de entrada do projeto). */
    openColumnId?: string
    epicId?: string | null
    blockers?: string[]
    actorId?: string
}

export interface LinkedTask {
    taskId: string
    created: boolean
    /** Outro importador está com a issue agora: a tarefa ainda não existe. */
    pending: boolean
}

/**
 * Cria a tarefa de uma issue ainda sem vínculo (rotina de sincronização e importação dos épicos). A issue é reservada
 * antes: dois importadores simultâneos geram uma tarefa só, e uma importação interrompida é retomada com o mesmo id.
 */
export async function createLinkedTask(project: ProjectDoc, issue: GithubIssueLite, mapping: GithubMappingDto, options: ImportIssueOptions = {}): Promise<LinkedTask> {
    const { repo } = project
    const fields = {
        repo,
        number: issue.number,
        url: issue.htmlUrl,
        state: issue.state,
        stateReason: issue.stateReason,
        issueUpdatedAt: issue.updatedAt ? new Date(issue.updatedAt) : null,
        origin: "github" as const,
    }
    const { taskId, status, token } = await reserveIssueLink(fields)
    if (status !== "mine") return { taskId, created: false, pending: status === "pending" }
    const codeOf = async () => (await DevTask.findById(taskId).select({ code: 1 }).lean())?.code

    /** Fecha o vínculo da tarefa gravada. Se a reserva mudou de mãos no caminho, vale a tarefa de quem ficou com a issue. */
    const settle = async (code: string, created: boolean): Promise<LinkedTask> => {
        if (await completeIssueReservation(repo, issue.number, token, code)) return { taskId, created, pending: false }
        let link = await findIssueLink(repo, issue.number)
        if (!link) {
            try {
                await createIssueLink({ ...fields, taskId, taskCode: code })
                return { taskId, created, pending: false }
            } catch (error) {
                if ((error as { code?: number }).code !== 11000) throw error
                link = await findIssueLink(repo, issue.number)
            }
        }
        // Mesma tarefa: quem assumiu a reserva a encontra gravada e conclui.
        if (!link || link.taskId === taskId) return { taskId, created, pending: false }
        await deleteTask(taskId, options.actorId ?? "system")
        return { taskId: link.taskId, created: false, pending: Boolean(link.reservedAt) }
    }

    const recovered = await codeOf()
    if (recovered) return settle(recovered, false)
    const type = mapTaskType(issue, mapping.typeRules)
    const priority = mapPriority(issue, mapping.priorityRules)
    const entry = options.openColumnId ?? project.entryColumnKey
    const columnId = columnForIssueState(issue.state, project.closedColumnKey ?? null, entry, entry) ?? entry
    const links = options.epicId || options.blockers?.length ? { epicId: options.epicId ?? null, blockers: options.blockers ?? [] } : {}
    if (!(await renewIssueReservation(repo, issue.number, token))) return { taskId, created: false, pending: true }
    let code: string
    try {
        const task = await createTaskFromIssue(
            {
                title: issue.title,
                description: taskDescriptionFromIssue(issue.body),
                projectId: String(project._id),
                columnId,
                taskType: issueTaskType(type.value, null),
                priority: priority.value,
                ...links,
            },
            { id: taskId, ...(options.actorId ? { actorId: options.actorId } : {}) },
        )
        code = task.code
    } catch (error) {
        // Com a tarefa gravada (por esta tentativa ou por quem assumiu a reserva), só falta o vínculo.
        const saved = await codeOf()
        if (saved) await settle(saved, false)
        else await releaseIssueReservation(repo, issue.number, token)
        throw error
    }
    return settle(code, true)
}

/** Conclui importações interrompidas: a issue delas pode não mudar mais e nunca voltar na leitura incremental. */
async function recoverAbandoned(project: ProjectDoc, mapping: GithubMappingDto, result: LinkSyncResult): Promise<void> {
    for (const number of await abandonedReservations(project.repo)) {
        try {
            const issue = toIssueLite(await githubRequest<unknown>(`/repos/${project.repo}/issues/${number}`, { label: `retomar issue ${project.repo}#${number}` }))
            if (issue) await processIssue(project, issue, mapping, result)
        } catch (error) {
            // Uma issue apagada ou sem acesso não pode parar a leitura do repositório inteiro.
            integrationDebug("github").warn(`${project.repo}#${number}: importação interrompida ainda não concluída (${errorMessage(error)})`)
        }
    }
}

async function fetchIssues(project: ProjectDoc): Promise<{ issues: GithubIssueLite[]; since: Date | null; etag: string | null; initial: boolean; notModified: boolean }> {
    if (!project.initialImportAt) {
        const startedAt = new Date()
        const raw = await githubPaginate<unknown>(`/repos/${project.repo}/issues?state=open&per_page=100`, { label: `issues abertas de ${project.repo}`, maxPages: 10 })
        return { issues: raw.map(toIssueLite).filter((issue): issue is GithubIssueLite => issue !== null), since: startedAt, etag: null, initial: true, notModified: false }
    }
    const since = project.since ?? project.initialImportAt
    const path = `/repos/${project.repo}/issues?state=all&sort=updated&direction=asc&per_page=100&since=${encodeURIComponent(new Date(since).toISOString())}`
    const first = await githubRequestFull<unknown[]>(path, { etag: project.etag, label: `issues alteradas de ${project.repo}` })
    if (first.notModified) return { issues: [], since: new Date(since), etag: project.etag, initial: false, notModified: true }
    const raw = [...(first.data ?? [])]
    if (first.next) raw.push(...(await githubPaginate<unknown>(first.next, { label: `issues alteradas de ${project.repo}`, maxPages: 9 })))
    const issues = raw.map(toIssueLite).filter((issue): issue is GithubIssueLite => issue !== null)
    const latest = issues.reduce<Date>((max, issue) => (issue.updatedAt && new Date(issue.updatedAt) > max ? new Date(issue.updatedAt) : max), new Date(since))
    return { issues, since: latest, etag: first.etag, initial: false, notModified: false }
}

export async function syncGithubIssues(): Promise<string> {
    const config = await getIntegrationConfig("github")
    if (!config.token) return "Pulada: GitHub sem token"

    await dbConnect()
    const projects = await Project.find({ enabled: true }).lean()
    if (projects.length === 0) return "Nenhum vínculo ativo"

    const dbg = integrationDebug("github")
    const mapping = await getMapping()
    const columns = new Set((await TaskBoardColumn.find().select({ key: 1 }).lean()).map((column) => column.key))
    const summary: string[] = []

    for (const project of projects) {
        const result: LinkSyncResult = { created: 0, linked: 0, updated: 0 }
        try {
            if (!columns.has(project.entryColumnKey)) throw new Error("a coluna de entrada não existe mais (edite o vínculo)")
            const fetched = await fetchIssues(project)
            for (const issue of fetched.issues) await processIssue(project, issue, mapping, result)
            await recoverAbandoned(project, mapping, result)
            const parts = [
                fetched.notModified ? "sem mudanças" : `${fetched.issues.filter((issue) => !issue.isPullRequest).length} issue(s) lida(s)`,
                result.created ? `${result.created} tarefa(s) nova(s)` : null,
                result.linked ? `${result.linked} vinculada(s) a tarefas existentes` : null,
                result.updated ? `${result.updated} issue(s) atualizada(s)` : null,
            ].filter(Boolean)
            const message = `${fetched.initial ? "Importação inicial: " : ""}${parts.join("; ")}`
            await Project.updateOne(
                { _id: project._id },
                { $set: { since: fetched.since, etag: fetched.etag, ...(fetched.initial ? { initialImportAt: new Date() } : {}), lastSync: { at: new Date(), ok: true, message } } },
            )
            summary.push(`${project.repo}: ${message}`)
        } catch (error) {
            const message = errorMessage(error)
            await Project.updateOne({ _id: project._id }, { $set: { lastSync: { at: new Date(), ok: false, message } } })
            dbg.warn(`${project.repo}: ${message}`)
            summary.push(`${project.repo}: falhou (${message})`)
        }
    }

    await publishGithubUpdated("sync")
    return summary.join(" | ")
}
