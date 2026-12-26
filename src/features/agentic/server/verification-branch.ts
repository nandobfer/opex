import { GithubError, githubRequest } from "@/features/github/client"
import { getOpencodeClient, runOpencodeShell } from "@nandobfer/integracoes/modules/integrations/ia/ai/opencode-client"
import { shellQuote as q } from "../preview-backup"
import { requiredJobs, safePush, supportsImageOnly } from "../verification-workflow"
import type { VerificationSettings } from "../schemas"

export async function contract(repo: string, file: string, settings: VerificationSettings, remote: boolean, branch: string) {
    const base = `/repos/${repo}`
    const { default_branch: ref } = await githubRequest<{ default_branch: string }>(base)
    const { sha: revision } = await githubRequest<{ sha: string }>(`${base}/commits/${encodeURIComponent(ref)}`)
    const files = await githubRequest<{ name: string; type: string }[]>(`${base}/contents/.github/workflows?ref=${revision}`).catch((error) => {
        if (error instanceof GithubError && error.code === "NOT_FOUND") return []
        throw error
    })
    if (!files.some((f) => f.name === file)) return null
    const workflow = await githubRequest<{ state: string }>(`${base}/actions/workflows/${file}`)
    if (workflow.state !== "active") return null
    let expected: string[] | null = null
    let tests: string[] | null = null,
        types: string[] | null = null
    let imageOnly = false
    const validationSteps: Record<string, string> = {}
    const extraSteps: Record<string, string> = {}
    for (const f of files.filter((f) => /\.ya?ml$/i.test(f.name))) {
        if (f.type !== "file") return null
        const { content } = await githubRequest<{ content: string }>(`${base}/contents/.github/workflows/${encodeURIComponent(f.name)}?ref=${revision}`)
        const text = Buffer.from(content, "base64").toString()
        try {
            if (!safePush(text, branch)) return null
            if (f.name === file) {
                expected = requiredJobs(text, settings, remote, "both", validationSteps)
                if (remote && !expected) tests = requiredJobs(text, settings, true, "tests", validationSteps)
                imageOnly = remote && !!(expected || tests) && supportsImageOnly(text, settings)
            }
            if (remote && f.name === settings.workflow && file !== f.name) types = requiredJobs(text, settings, false, "types", extraSteps)
        } catch {
            return null
        }
    }
    if (expected) return { ref, expected, revision, imageOnly, validationSteps }
    if (!tests || !types || types.length !== 1 || tests.includes(types[0]!)) return null
    if ((await githubRequest<{ state: string }>(`${base}/actions/workflows/${settings.workflow}`)).state !== "active") return null
    return {
        ref,
        expected: [...tests, ...types],
        revision,
        imageOnly,
        validationSteps: { ...validationSteps, ...extraSteps },
        complement: { workflow: settings.workflow, name: types[0]! },
    }
}

async function git(path: string, command: string) {
    const result = await runOpencodeShell(await getOpencodeClient(), path, command, { timeoutMs: 60000 })
    if (result.exitCode !== 0) throw new Error("Confira o worktree, a branch da tarefa e o acesso ao GitHub.")
    return result.output.trim()
}
export async function cleanHead(path: string, branch: string) {
    const sha = await git(path, `test "$(git branch --show-current)" = ${q(branch)} && test -z "$(git status --porcelain)" && git rev-parse HEAD`)
    if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error("Commit inválido")
    return sha
}
export async function publishBranch(path: string, branch: string, repo: string, sha: string, ref: string, revision: string) {
    if (branch === ref || branch === "main" || !/^[\w./-]+$/.test(branch) || !/^\w[\w.-]*\/[\w.-]+$/.test(repo))
        throw new Error("Branch ou repositório inválido")
    const target = q(`refs/heads/${branch}`)
    await git(
        path,
        `set -e
test "$(git remote get-url --push origin)" = "$(git remote get-url origin)"
case "$(git remote get-url origin)" in ${["https://github.com/", "git@github.com:"].flatMap((prefix) => [q(prefix + repo), q(prefix + repo + ".git")]).join("|")}) ;; *) exit 1;; esac
git fetch -q origin ${q("refs/heads/" + ref)}
test "$(git rev-parse FETCH_HEAD)" = ${q(revision)}
git diff --quiet ${q(revision)} ${q(sha)} -- .github/workflows
if [ "$(git ls-remote origin ${target} | cut -f1)" != ${q(sha)} ]; then git push -q origin ${q(sha)}:${target}; fi
test "$(git ls-remote origin ${target} | cut -f1)" = ${q(sha)}`,
    )
}
