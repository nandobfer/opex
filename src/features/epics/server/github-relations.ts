import { GithubError, githubGraphql, githubRequest, type GithubGraphqlError } from "@/features/github/client"
import { issueRefKey, type IssueKeyRef } from "../keys"

/** Relações formais do GitHub (sub-issue e "bloqueada por"): leitura em lote e escrita. Somente servidor. */

export interface RelatedIssue extends IssueKeyRef {
    title: string
    url: string
    state: "open" | "closed"
    stateReason: string | null
}

export interface IssueRelations extends RelatedIssue {
    /** Id numérico (o que a API de escrita recebe). */
    databaseId: number
    parent: RelatedIssue | null
    blockedBy: RelatedIssue[]
    subIssues: RelatedIssue[]
    /** O que foi lido por inteiro. Numa resposta parcial, a ausência de uma relação não prova nada. */
    complete: Record<RelationField, boolean>
}

type RelationField = "parent" | "blockedBy" | "subIssues"

const BATCH = 20
const LITE = "number title url state stateReason repository { nameWithOwner }"

interface RawLite {
    number: number
    title: string
    url: string
    state: string
    stateReason: string | null
    repository: { nameWithOwner: string }
}

interface RawList {
    nodes: (RawLite | null)[] | null
    pageInfo?: { hasNextPage: boolean }
}

interface RawIssue extends RawLite {
    databaseId: number
    parent: RawLite | null
    blockedBy?: RawList | null
    subIssues?: RawList | null
}

const toRelated = (raw: RawLite): RelatedIssue => ({
    repo: raw.repository.nameWithOwner.toLowerCase(),
    number: raw.number,
    title: raw.title,
    url: raw.url,
    state: raw.state.toLowerCase() === "closed" ? "closed" : "open",
    stateReason: raw.stateReason?.toLowerCase() ?? null,
})

const relatedList = (list: RawList | null | undefined) => (list?.nodes ?? []).filter((node): node is RawLite => node !== null).map(toRelated)

const listComplete = (list: RawList | null | undefined) => Boolean(list?.nodes) && !list!.nodes!.includes(null) && !list!.pageInfo?.hasNextPage

/** Números por repositório, sem repetir. */
export function groupByRepo(refs: readonly IssueKeyRef[]): Map<string, number[]> {
    const groups = new Map<string, Set<number>>()
    for (const ref of refs) {
        const repo = ref.repo.toLowerCase()
        groups.set(repo, (groups.get(repo) ?? new Set<number>()).add(ref.number))
    }
    return new Map([...groups].map(([repo, numbers]) => [repo, [...numbers]]))
}

/** Relações das issues pedidas, por `issue:<repo>#<n>`; issue inexistente (ou sem acesso) fica fora do mapa. */
export async function readIssueRelations(refs: readonly IssueKeyRef[]): Promise<Map<string, IssueRelations>> {
    const result = new Map<string, IssueRelations>()
    for (const [repo, numbers] of groupByRepo(refs)) {
        const [owner, name] = repo.split("/")
        for (let start = 0; start < numbers.length; start += BATCH) {
            const chunk = numbers.slice(start, start + BATCH)
            const fields = `databaseId ${LITE} parent { ${LITE} } blockedBy(first: 50) { pageInfo { hasNextPage } nodes { ${LITE} } } subIssues(first: 100) { pageInfo { hasNextPage } nodes { ${LITE} } }`
            const query = `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${chunk.map((number) => `i${number}: issue(number: ${number}) { ${fields} }`).join("\n")} } }`
            const errors: GithubGraphqlError[] = []
            const data = await githubGraphql<{ repository: Record<string, RawIssue | null> | null }>(query, { owner, name }, { label: "épicos: relações", onErrors: (items) => errors.push(...items) })
            for (const number of chunk) {
                const raw = data?.repository?.[`i${number}`]
                if (!raw) continue
                const failed = (field: RelationField) => errors.some((error) => error.path?.[1] === `i${number}` && error.path[2] === field)
                const complete = { parent: !failed("parent"), blockedBy: !failed("blockedBy") && listComplete(raw.blockedBy), subIssues: !failed("subIssues") && listComplete(raw.subIssues) }
                // A chave é a da issue pedida (transferida, ela responde com outro repositório).
                result.set(issueRefKey({ repo, number }), { ...toRelated(raw), databaseId: raw.databaseId, parent: raw.parent ? toRelated(raw.parent) : null, blockedBy: relatedList(raw.blockedBy), subIssues: relatedList(raw.subIssues), complete })
            }
        }
    }
    return result
}

/** Uma issue do GitHub (para citar uma bloqueadora externa); PR não vale. */
export async function readIssue(ref: IssueKeyRef): Promise<RelatedIssue | null> {
    return (await readIssueRelations([ref])).get(issueRefKey(ref)) ?? null
}

/** Remoção de uma relação que já não existe conta como feita. */
async function ignoreMissing(run: Promise<unknown>): Promise<void> {
    try {
        await run
    } catch (error) {
        if (!(error instanceof GithubError && error.status === 404)) throw error
    }
}

const issuePath = (issue: IssueKeyRef) => `/repos/${issue.repo}/issues/${issue.number}`

export async function addSubIssue(parent: IssueKeyRef, childDatabaseId: number): Promise<void> {
    await githubRequest(`${issuePath(parent)}/sub_issues`, { method: "POST", body: { sub_issue_id: childDatabaseId, replace_parent: true }, label: "épicos: adicionar sub-issue" })
}

export async function removeSubIssue(parent: IssueKeyRef, childDatabaseId: number): Promise<void> {
    await ignoreMissing(githubRequest(`${issuePath(parent)}/sub_issue`, { method: "DELETE", body: { sub_issue_id: childDatabaseId }, label: "épicos: remover sub-issue" }))
}

export async function addBlockedBy(blocked: IssueKeyRef, blockerDatabaseId: number): Promise<void> {
    await githubRequest(`${issuePath(blocked)}/dependencies/blocked_by`, { method: "POST", body: { issue_id: blockerDatabaseId }, label: "épicos: adicionar dependência" })
}

export async function removeBlockedBy(blocked: IssueKeyRef, blockerDatabaseId: number): Promise<void> {
    await ignoreMissing(githubRequest(`${issuePath(blocked)}/dependencies/blocked_by/${blockerDatabaseId}`, { method: "DELETE", label: "épicos: remover dependência" }))
}
