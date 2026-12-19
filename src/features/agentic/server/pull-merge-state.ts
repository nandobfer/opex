import { githubRequest } from "@/features/github/client"
import { pullHasConflict } from "../logic"

/**
 * Estado de merge do PR no GitHub depois de um turno de merge (OPE-266): confirmação server-side do
 * merge e, quando não houve, se o bloqueio é conflito. Logo depois de uma recusa o GitHub pode ainda
 * estar calculando (`mergeable: null`): a leitura é repetida algumas vezes com uma espera curta e,
 * se continuar indefinida, devolve a última leitura (quem chama não decide por suposição).
 */

export interface GithubPullMergeState {
    merged: boolean
    /** `open` ou `closed` (fechado sem merge quando `merged` é falso). */
    state?: string
    merged_at: string | null
    merge_commit_sha: string | null
    mergeable?: boolean | null
    mergeable_state?: string | null
    base?: { ref: string; sha: string } | null
    head?: { ref: string; sha: string } | null
}

export const PULL_MERGE_STATE_ATTEMPTS = 4
export const PULL_MERGE_STATE_DELAY_MS = 2000

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export async function readPullMergeState(repo: string, number: number, options: { attempts?: number; delayMs?: number } = {}): Promise<GithubPullMergeState> {
    const attempts = Math.max(1, options.attempts ?? PULL_MERGE_STATE_ATTEMPTS)
    const delayMs = options.delayMs ?? PULL_MERGE_STATE_DELAY_MS
    let pull = await githubRequest<GithubPullMergeState>(`/repos/${repo}/pulls/${number}`)
    for (let attempt = 1; attempt < attempts && !pull.merged && pull.mergeable == null && !pullHasConflict(pull); attempt++) {
        if (delayMs > 0) await wait(delayMs)
        pull = await githubRequest<GithubPullMergeState>(`/repos/${repo}/pulls/${number}`)
    }
    return pull
}
