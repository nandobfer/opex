import { DomainError } from "@/lib/api/route"
import { Project } from "@/lib/db/models/Project"
import { githubRequest } from "@/features/github/client"
import { toIssueLite } from "@/features/github/logic"
import { toGithubDomainError } from "@/features/github/server/errors"
import { getMapping } from "@/features/github/server/mappings"
import { createLinkedTask } from "@/features/github/server/sync"
import { EPIC_ERROR } from "../constants"
import { issueRefKey, parseIssueRef, type IssueKeyRef } from "../keys"
import { linkChildren, loadActiveEpic, type LinkChildrenResult } from "./children"
import { taskIdsByIssue } from "./dependencies"

/** Importação de issues que ainda não têm tarefa no Opex. */

/** Espera curta quando a rotina do GitHub está importando a mesma issue. */
const PENDING_ATTEMPTS = 10
const PENDING_WAIT_MS = 300

export interface ImportOptions {
    /** Coluna da issue aberta; `null` recusa a aberta (épico sem coluna). */
    openColumnId: string | null
    epicId?: string | null
    blockers?: string[]
}

/** Tarefa da issue: a que já existe ou uma nova (fechada, vai para a coluna de conclusão do projeto). */
export async function importIssue(ref: IssueKeyRef, options: ImportOptions, actorId: string): Promise<{ taskId: string; created: boolean }> {
    const existing = (await taskIdsByIssue([ref])).get(issueRefKey(ref))
    if (existing) return { taskId: existing, created: false }
    const label = `${ref.repo}#${ref.number}`
    const project = (await Project.find({}).lean()).find((item) => item.repo.toLowerCase() === ref.repo.toLowerCase())
    if (!project) throw new DomainError(400, `O repositório ${ref.repo} não está vinculado a um projeto do Opex`, EPIC_ERROR.childInvalid)
    const issue = toIssueLite(await githubRequest<unknown>(`/repos/${project.repo}/issues/${ref.number}`, { label: `ler issue ${label}` }).catch(toGithubDomainError))
    if (!issue || issue.isPullRequest) throw new DomainError(400, `${label} não é uma issue`, EPIC_ERROR.childInvalid)
    if (issue.state === "open" && !options.openColumnId) throw new DomainError(400, `${label} está aberta: escolha uma coluna para o épico`, EPIC_ERROR.childInvalid)
    const mapping = await getMapping()
    const create = () => createLinkedTask(project, issue, mapping, { openColumnId: options.openColumnId ?? undefined, epicId: options.epicId, blockers: options.blockers, actorId })
    let task = await create()
    for (let attempt = 0; task.pending && attempt < PENDING_ATTEMPTS; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, PENDING_WAIT_MS))
        task = await create()
    }
    if (task.pending) throw new DomainError(409, `${label} está sendo importada agora. Tente novamente em instantes`, EPIC_ERROR.locked)
    return { taskId: task.taskId, created: task.created }
}

/** Importa (ou só vincula, se já houver tarefa) as issues pedidas ao épico. */
export async function importEpicIssues(epicId: string, issues: readonly string[], actorId: string, options: { transfer?: boolean } = {}): Promise<LinkChildrenResult & { imported: string[]; errors: { issue: string; error: string }[] }> {
    const { epic } = await loadActiveEpic(epicId)
    const refs = issues.map((value) => ({ value, ref: parseIssueRef(value) }))
    const invalid = refs.filter((item) => !item.ref)
    if (invalid.length) throw new DomainError(400, `Issue inválida: ${invalid.map((item) => item.value).join(", ")}. Use dono/repositorio#número ou a URL`, EPIC_ERROR.childInvalid)
    const imported: string[] = []
    const existing: string[] = []
    const errors: { issue: string; error: string }[] = []
    for (const { value, ref } of refs) {
        try {
            const { taskId, created } = await importIssue(ref!, { openColumnId: epic.columnKey, epicId }, actorId)
            ;(created ? imported : existing).push(taskId)
        } catch (error) {
            if (!(error instanceof DomainError)) throw error
            errors.push({ issue: value, error: error.message })
        }
    }
    const result = existing.length ? await linkChildren(epicId, existing, actorId, options) : { linked: [], transferred: [], skipped: [], activeBlocked: [] }
    return { ...result, imported, errors }
}
