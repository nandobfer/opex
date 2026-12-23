/**
 * GitHub simulado com estado (issues, sub-issues, bloqueios e PRs) para os testes dos épicos: responde às consultas
 * GraphQL por apelido (`i12: issue(number: 12)`, `p7: pullRequest(number: 7)`) e às escritas REST das relações. Nunca
 * usa a rede. Use em `vi.mock('@/features/github/client', …)` com `clientMock()`.
 */

export interface FakePr {
    number: number
    title?: string
    body?: string
    state?: "OPEN" | "CLOSED" | "MERGED"
    baseRef?: string
    /** Issues que o GitHub liga ao PR como "fecha". */
    closes?: number[]
    /** Issues citadas pelo PR (linha do tempo). */
    mentions?: number[]
}

interface FakeIssue {
    repo: string
    number: number
    databaseId: number
    createdAt: string
    title: string
    body: string
    /** Versões da descrição, da mais nova para a mais antiga (vazio = nunca editada); `null` = apagada do histórico. */
    edits: (string | null)[]
    state: "OPEN" | "CLOSED"
    stateReason: string | null
    parent: string | null
    blockedBy: Set<string>
}

class FakeGithubError extends Error {
    constructor(
        message: string,
        readonly code: string,
        readonly status: number | null = null,
    ) {
        super(message)
        this.name = "GithubError"
    }
}

const keyOf = (repo: string, number: number) => `${repo.toLowerCase()}#${number}`

export function fakeGithub() {
    const issues = new Map<string, FakeIssue>()
    const pulls = new Map<string, FakePr[]>()
    const calls: { path: string; method: string; body: unknown }[] = []
    let failure: string | null = null
    let failAt: ((path: string) => boolean) | null = null
    let loseAt: ((path: string, method: string) => boolean) | null = null
    const hidden = new Set<string>()
    const unreadable = new Map<string, "blockedBy" | "subIssues">()
    let otherAccount = false
    let sequence = 9000

    const byDatabaseId = (id: number) => [...issues.values()].find((issue) => issue.databaseId === id)
    const lite = (key: string) => {
        const issue = issues.get(key)
        return issue ? { number: issue.number, title: issue.title, url: `https://github.com/${issue.repo}/issues/${issue.number}`, state: issue.state, stateReason: issue.stateReason, repository: { nameWithOwner: issue.repo } } : null
    }
    const rawPr = (repo: string, pr: FakePr) => ({
        number: pr.number,
        title: pr.title ?? `PR ${pr.number}`,
        body: pr.body ?? "",
        url: `https://github.com/${repo}/pull/${pr.number}`,
        state: pr.state ?? "MERGED",
        mergedAt: (pr.state ?? "MERGED") === "MERGED" ? "2026-12-01T10:00:00Z" : null,
        baseRefName: pr.baseRef ?? "main",
        mergeCommit: (pr.state ?? "MERGED") === "MERGED" ? { oid: `sha${pr.number}` } : null,
        repository: { nameWithOwner: repo },
    })

    const github = {
        issues,
        calls,
        writes: () => calls.filter((call) => call.method !== "GET" && call.path !== "graphql"),
        reset() {
            issues.clear()
            pulls.clear()
            calls.length = 0
            failure = null
            failAt = null
            loseAt = null
            hidden.clear()
            unreadable.clear()
            otherAccount = false
            sequence = 9000
        },
        fail(message: string | null) {
            failure = message
        },
        failWhen(test: ((path: string) => boolean) | null) {
            failAt = test
        },
        /** A escrita acontece, mas a resposta se perde (queda de conexão). */
        loseResponseWhen(test: ((path: string, method: string) => boolean) | null) {
            loseAt = test
        },
        /** O token da integração passa a ser de outra conta: as issues já criadas não são mais "dela". */
        switchAccount() {
            otherAccount = true
        },
        /** Issue que o token não enxerga: volta nula, como no GraphQL do GitHub. */
        hide(key: string, value = true) {
            if (value) hidden.add(key)
            else hidden.delete(key)
        },
        /** Resposta parcial: a lista da issue volta nula, com um erro junto dos dados. */
        breakList(key: string, field: "blockedBy" | "subIssues" | null) {
            if (field) unreadable.set(key, field)
            else unreadable.delete(key)
        },
        addIssue(repo: string, number: number, fields: Partial<Pick<FakeIssue, "title" | "body" | "state" | "stateReason">> = {}) {
            const issue: FakeIssue = { repo: repo.toLowerCase(), number, databaseId: number * 1000 + issues.size, createdAt: new Date().toISOString(), title: `Issue ${number}`, body: "", edits: [], state: "OPEN", stateReason: null, parent: null, blockedBy: new Set(), ...fields }
            issues.set(keyOf(repo, number), issue)
            return issue
        },
        addPr(repo: string, pr: FakePr) {
            pulls.set(repo.toLowerCase(), [...(pulls.get(repo.toLowerCase()) ?? []).filter((item) => item.number !== pr.number), pr])
        },
        /** Alguém edita a descrição no GitHub; `erase` apaga a versão original do histórico. */
        editBody(key: string, body: string, { erase = false } = {}) {
            const issue = issues.get(key)!
            issue.edits = [body, ...(issue.edits.length ? issue.edits : [issue.body])]
            if (erase) issue.edits[issue.edits.length - 1] = null
            issue.body = body
        },
        setParent(child: string, parent: string | null) {
            issues.get(child)!.parent = parent
        },
        block(blocked: string, blocker: string) {
            issues.get(blocked)!.blockedBy.add(blocker)
        },
        parentOf: (key: string) => issues.get(key)?.parent ?? null,
        blockersOf: (key: string) => [...(issues.get(key)?.blockedBy ?? [])],

        async graphql(query: string, variables: { owner?: string; name?: string } = {}, options: { onErrors?: (errors: { message: string; path: string[] }[]) => void } = {}) {
            calls.push({ path: "graphql", method: "POST", body: { query, variables } })
            if (failure) throw new FakeGithubError(failure, "UNAVAILABLE", 502)
            const repo = `${variables.owner}/${variables.name}`.toLowerCase()
            const repository: Record<string, unknown> = { defaultBranchRef: { name: "main" } }
            for (const match of query.matchAll(/i(\d+): issue\(number: \d+\)/g)) {
                const number = Number(match[1])
                const key = keyOf(repo, number)
                const issue = hidden.has(key) ? undefined : issues.get(key)
                const broken = unreadable.get(key)
                if (issue && broken) options.onErrors?.([{ message: "Something went wrong", path: ["repository", `i${number}`, broken] }])
                const own = pulls.get(repo) ?? []
                repository[`i${number}`] = issue
                    ? {
                          ...lite(keyOf(repo, number)),
                          body: issue.body,
                          viewerDidAuthor: !otherAccount,
                          userContentEdits: { totalCount: issue.edits.length, nodes: issue.edits.slice(-1).map((diff) => ({ deletedAt: diff === null ? "2026-12-10T10:00:00Z" : null, diff })) },
                          databaseId: issue.databaseId,
                          parent: issue.parent ? lite(issue.parent) : null,
                          blockedBy: broken === "blockedBy" ? null : { nodes: [...issue.blockedBy].map(lite) },
                          subIssues: broken === "subIssues" ? null : { nodes: [...issues.entries()].filter(([, item]) => item.parent === keyOf(repo, number)).map(([key]) => lite(key)) },
                          closedByPullRequestsReferences: { nodes: own.filter((pr) => pr.closes?.includes(number)).map((pr) => rawPr(repo, pr)) },
                          timelineItems: { nodes: own.filter((pr) => pr.mentions?.includes(number)).map((pr) => ({ source: rawPr(repo, pr) })) },
                      }
                    : null
            }
            for (const match of query.matchAll(/p(\d+): pullRequest\(number: \d+\)/g)) {
                const pr = (pulls.get(repo) ?? []).find((item) => item.number === Number(match[1]))
                repository[`p${match[1]}`] = pr ? rawPr(repo, pr) : null
            }
            return { repository }
        },

        async request(path: string, options: { method?: string; body?: Record<string, unknown> } = {}) {
            const method = options.method ?? "GET"
            calls.push({ path, method, body: options.body })
            if (failure || failAt?.(path)) throw new FakeGithubError(failure ?? "GitHub indisponível", "UNAVAILABLE", 502)
            const match = /^\/repos\/([^/]+\/[^/]+)\/issues(?:\/(\d+))?(?:\/(.+?))?(?:\?.*)?$/.exec(path)
            if (!match) throw new Error(`Chamada não simulada: ${method} ${path}`)
            const repo = match[1]!.toLowerCase()
            const raw = (issue: FakeIssue) => ({ number: issue.number, html_url: `https://github.com/${repo}/issues/${issue.number}`, title: issue.title, body: issue.body, state: issue.state.toLowerCase(), state_reason: issue.stateReason?.toLowerCase() ?? null, created_at: issue.createdAt, updated_at: "2026-12-10T10:00:00Z", labels: [], user: { login: "dono" } })
            if (!match[2] && method === "GET") return [...issues.values()].filter((issue) => issue.repo === repo).map(raw)
            if (!match[2] && method === "POST") {
                const created = github.addIssue(repo, ++sequence, { title: String(options.body?.title ?? ""), body: String(options.body?.body ?? "") })
                if (loseAt?.(path, method)) throw new FakeGithubError("Tempo esgotado", "UNAVAILABLE", 504)
                return raw(created)
            }
            const key = keyOf(repo, Number(match[2]))
            const issue = issues.get(key)
            if (!issue) throw new FakeGithubError("Não encontrado", "NOT_FOUND", 404)
            const action = match[3] ?? ""
            if (action === "sub_issues") byDatabaseId(Number(options.body?.sub_issue_id))!.parent = key
            else if (action === "sub_issue") byDatabaseId(Number(options.body?.sub_issue_id))!.parent = null
            else if (action === "dependencies/blocked_by") {
                const blocker = byDatabaseId(Number(options.body?.issue_id))!
                issue.blockedBy.add(keyOf(blocker.repo, blocker.number))
            } else if (action.startsWith("dependencies/blocked_by/")) {
                const blocker = byDatabaseId(Number(action.split("/").at(-1)))!
                issue.blockedBy.delete(keyOf(blocker.repo, blocker.number))
            } else if (!action && method === "PATCH") {
                if (options.body?.state) issue.state = options.body.state === "closed" ? "CLOSED" : "OPEN"
                issue.stateReason = issue.state === "CLOSED" ? String(options.body?.state_reason ?? "completed").toUpperCase() : null
            }
            return raw(issue)
        },

        clientMock: () => ({ GithubError: FakeGithubError, githubGraphql: github.graphql, githubRequest: github.request, getGithubToken: async () => "token" }),
    }
    return github
}

export type FakeGithub = ReturnType<typeof fakeGithub>
