/** Identidade das bloqueadoras e dos vínculos (módulo puro). */

export interface IssueKeyRef {
    repo: string
    number: number
}

export type BlockerKeyRef = { kind: "task"; id: string } | { kind: "issue"; repo: string; number: number } | { kind: "deleted"; id: string }

export const taskKey = (id: string) => `task:${id}`
export const deletedKey = (id: string) => `deleted:${id}`
export const issueRefKey = (issue: IssueKeyRef) => `issue:${issue.repo.toLowerCase()}#${issue.number}`

export function parseBlockerKey(key: string): BlockerKeyRef | null {
    if (key.startsWith("task:")) return { kind: "task", id: key.slice(5) }
    if (key.startsWith("deleted:")) return { kind: "deleted", id: key.slice(8) }
    const match = /^issue:([^#]+)#(\d+)$/.exec(key)
    return match ? { kind: "issue", repo: match[1]!, number: Number(match[2]) } : null
}

export const subIssueRelationKey = (childId: string, epicId: string) => `sub_issue:${childId}->${taskKey(epicId)}`
export const blockedByRelationKey = (taskId: string, blockerKey: string) => `blocked_by:${taskId}->${blockerKey}`

/** Identidade e versão de uma dependência gravada: recriada ou com outra decisão, já não é a que a pessoa viu. */
export const linkVersion = (id: string, exceptionAt: Date | string | number | null) => `${id}@${exceptionAt === null ? "" : new Date(exceptionAt).getTime()}`

/** `dono/nome#12` (ou a URL da issue) → referência; `null` quando não é uma issue. */
export function parseIssueRef(value: string): IssueKeyRef | null {
    const text = value.trim()
    const url = /github\.com\/([\w.-]+\/[\w.-]+)\/issues\/(\d+)/i.exec(text)
    const short = /^([\w.-]+\/[\w.-]+)#(\d+)$/.exec(text)
    const match = url ?? short
    return match ? { repo: match[1]!.toLowerCase(), number: Number(match[2]) } : null
}
