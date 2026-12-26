import { githubRequest } from "@/features/github/client"
import { ciFailureState, type GithubCheckRun, type GithubCommitStatus } from "../ci"

export async function fetchCiState(repo: string, sha: string) {
    const [checks, combined] = await Promise.all([
        githubRequest<{ check_runs?: GithubCheckRun[] }>(`/repos/${repo}/commits/${sha}/check-runs?per_page=100`),
        githubRequest<{ statuses?: GithubCommitStatus[] }>(`/repos/${repo}/commits/${sha}/status`),
    ])
    return ciFailureState(checks.check_runs ?? [], combined.statuses ?? [])
}
