import { dbConnect } from "@/lib/db"
import { DevTask } from "@/lib/db/models/DevTask"
import { Project, type IProject } from "@/lib/db/models/Project"
import { TaskBoardColumn } from "@/lib/db/models/TaskBoard"
import { getIntegrationConfig } from "@/lib/integrations/runtime"
import { integrationDebug } from "@/lib/integrations/server"
import { DomainError } from "@/lib/api/route"
import { logger } from "@/lib/logger"
import { awaitsOpenOperation } from "@/features/epics/server/open-operations"
import { TaskClaimLostError, type TaskClaim } from "@/features/tasks/server/claim"
import { createTaskFromIssue } from "@/features/tasks/server/service"
import { GithubError, githubPaginate, githubRequest, githubRequestFull } from "../client"
import { columnForIssueState, isCompleteIssue, mapPriority, issueTaskType, mapTaskType, mentionsIssue, taskDescriptionFromIssue, toIssueLite, type GithubIssueLite } from "../logic"
import type { GithubMappingDto } from "../types"
import { errorMessage } from "./errors"
import { abandonedReservations, completeIssueReservation, createIssueLink, findIssueLink, releaseIssueReservation, renewIssueReservation, reserveIssueLink, updateIssueState } from "./issue-links"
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

/** Processa uma issue de um projeto (exportado para testes). `false`: ela ficou para depois e precisa ser relida. */
export async function processIssue(project: ProjectDoc, issue: GithubIssueLite, mapping: GithubMappingDto, result: LinkSyncResult): Promise<boolean> {
    if (issue.isPullRequest) return true
    const importTask = async () => {
        const task = await createLinkedTask(project, issue, mapping)
        if (task.created) result.created++
        return !task.pending
    }
    const existingLink = await findIssueLink(project.repo, issue.number)
    // Importação interrompida (ou em andamento em outro lugar): a reserva decide quem continua.
    if (existingLink?.reservedAt) return importTask()
    if (existingLink) {
        // Vinculada: last-write-wins (puxa da issue ou empurra a tarefa).
        const status = await reconcileTaskIssue(project, issue, existingLink, mapping)
        if (status !== "applied" && status !== "pushed" && (await updateIssueState(project.repo, issue.number, issue.state, issue.stateReason))) result.updated++
        return true
    }

    // Issue recém-criada por uma operação de épico ainda em aberto: quem a vincula é a própria operação.
    if (await awaitsOpenOperation({ id: String(project._id), repo: project.repo }, issue)) return false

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
        return true
    }

    return importTask()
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
    /** Conclui o vínculo. Quem assumiu a reserva grava a mesma tarefa, então ela continua valendo. */
    const settle = async (code: string) => (await completeIssueReservation(repo, issue.number, token, code)) || (await findIssueLink(repo, issue.number))?.taskId === taskId

    const recovered = await codeOf()
    if (recovered) {
        await settle(recovered)
        return { taskId, created: false, pending: false }
    }
    const type = mapTaskType(issue, mapping.typeRules)
    const priority = mapPriority(issue, mapping.priorityRules)
    const entry = options.openColumnId ?? project.entryColumnKey
    const columnId = columnForIssueState(issue.state, project.closedColumnKey ?? null, entry, entry) ?? entry
    const links = options.epicId || options.blockers?.length ? { epicId: options.epicId ?? null, blockers: options.blockers ?? [] } : {}
    const claim: TaskClaim = {
        renew: () => renewIssueReservation(repo, issue.number, token),
        complete: (code) =>
            settle(code).catch((error: unknown) => {
                // A tarefa já existe e o id não muda: a rotina conclui o vínculo depois.
                logger.warn({ err: error, repo, number: issue.number }, "[github] Vínculo da issue importada ainda não concluído")
                return true
            }),
    }
    try {
        await createTaskFromIssue(
            {
                title: issue.title,
                description: taskDescriptionFromIssue(issue.body),
                projectId: String(project._id),
                columnId,
                taskType: issueTaskType(type.value, null),
                priority: priority.value,
                ...links,
            },
            { id: taskId, claim, ...(options.actorId ? { actorId: options.actorId } : {}) },
        )
        return { taskId, created: true, pending: false }
    } catch (error) {
        if (error instanceof TaskClaimLostError) return { taskId, created: false, pending: true }
        const saved = await codeOf()
        if (saved) await settle(saved)
        else await releaseIssueReservation(repo, issue.number, token, error instanceof DomainError)
        // Outro importador gravou a mesma tarefa antes.
        if (saved && (error as { code?: unknown }).code === 11000) return { taskId, created: false, pending: false }
        throw error
    }
}

/**
 * Relê o que ficou para depois (operação de épico em aberto, importação de outro processo ou interrompida): a issue pode
 * não mudar mais e nunca voltar na leitura incremental.
 */
async function recheckWaiting(project: ProjectDoc, mapping: GithubMappingDto, result: LinkSyncResult, waiting: Set<number>, read: ReadonlySet<number>): Promise<void> {
    const numbers = new Set([...waiting, ...(await abandonedReservations(project.repo))])
    for (const number of numbers) {
        // Já conferida neste ciclo.
        if (read.has(number)) continue
        try {
            const raw = await githubRequest<unknown>(`/repos/${project.repo}/issues/${number}`, { label: `reler issue ${project.repo}#${number}` })
            const issue = isCompleteIssue(raw, number) ? toIssueLite(raw) : null
            // Resposta 2xx sem corpo legível ou parcial não diz o que a issue é: ela continua esperando.
            if (!issue) throw new GithubError("O GitHub respondeu sem todos os dados da issue", "UNAVAILABLE")
            if (await processIssue(project, issue, mapping, result)) waiting.delete(number)
            else waiting.add(number)
        } catch (error) {
            // Uma issue apagada ou sem acesso não pode parar a leitura do repositório inteiro.
            if ((error as { status?: number }).status === 410) waiting.delete(number)
            else waiting.add(number)
            integrationDebug("github").warn(`${project.repo}#${number}: ainda não importada (${errorMessage(error)})`)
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

/**
 * Grava o resultado do ciclo só se o vínculo ainda é o lido no início. Trocar de repositório mantém o `_id` e zera
 * `initialImportAt`: o cursor e as pendências de um repositório nunca valem para outro. `false`: descartado.
 */
async function saveCycle(project: ProjectDoc, fields: Partial<IProject>): Promise<boolean> {
    const saved = await Project.updateOne({ _id: project._id, repo: project.repo, initialImportAt: project.initialImportAt ?? null }, { $set: fields })
    return saved.matchedCount > 0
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
            const waiting = new Set(project.pendingIssues ?? [])
            for (const issue of fetched.issues) {
                if (await processIssue(project, issue, mapping, result)) waiting.delete(issue.number)
                else waiting.add(issue.number)
            }
            await recheckWaiting(project, mapping, result, waiting, new Set(fetched.issues.map((issue) => issue.number)))
            const parts = [
                fetched.notModified ? "sem mudanças" : `${fetched.issues.filter((issue) => !issue.isPullRequest).length} issue(s) lida(s)`,
                result.created ? `${result.created} tarefa(s) nova(s)` : null,
                result.linked ? `${result.linked} vinculada(s) a tarefas existentes` : null,
                result.updated ? `${result.updated} issue(s) atualizada(s)` : null,
                waiting.size ? `${waiting.size} aguardando para importar (${[...waiting].map((number) => `#${number}`).join(", ")})` : null,
            ].filter(Boolean)
            const message = `${fetched.initial ? "Importação inicial: " : ""}${parts.join("; ")}`
            const saved = await saveCycle(project, { since: fetched.since, etag: fetched.etag, pendingIssues: [...waiting], ...(fetched.initial ? { initialImportAt: new Date() } : {}), lastSync: { at: new Date(), ok: true, message } })
            summary.push(`${project.repo}: ${message}${saved ? "" : " (vínculo alterado durante a leitura: posição não gravada)"}`)
        } catch (error) {
            const message = errorMessage(error)
            await saveCycle(project, { lastSync: { at: new Date(), ok: false, message } })
            dbg.warn(`${project.repo}: ${message}`)
            summary.push(`${project.repo}: falhou (${message})`)
        }
    }

    await publishGithubUpdated("sync")
    return summary.join(" | ")
}
