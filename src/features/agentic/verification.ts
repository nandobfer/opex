import { DEFAULT_VERIFICATION, type CentralConfig, type VerificationSettings } from "./schemas"
import { ciFailureState, type GithubCheckRun } from "./ci"

export function verificationSettings(git: CentralConfig["git"], global?: VerificationSettings) {
    return (git.inheritVerification === false ? git.verification : global) ?? DEFAULT_VERIFICATION
}
export interface Verification {
    id: string
    sha: string
    repo: string
    branch: string
    workflow: string
    expected: string[]
    source: "preview" | "workflow" | "pr"
    attempt?: string
    runId?: number
    runAttempt?: number
    status: "queued" | "running" | "failed" | "passed" | "correcting" | "unavailable" | "rerunning" | "stale"
    startedAt: string
    finishedAt?: string
    message?: string
    jobs: GithubCheckRun[]
    kind?: "code" | "infrastructure" | "unknown"
    retries: number
    ciFixAttempts: number
    limit: number | null
    ciFixKey?: string
    ciFixLimitNotified?: boolean
    waitingFix?: boolean
    imageOnly?: boolean
    validationSteps?: Record<string, string>
    dispatch?: { phase: "reserved" | "sending" | "confirmed" | "rejected"; ref: string; revision: string; at: string }
    reruns?: { id: number; attempt: number; sentAt?: string }[]
    complement?: { workflow: string; name: string; runId?: number; runAttempt?: number; startedAt: string }
}
export const labels = {
    queued: "Na fila",
    running: "Rodando",
    failed: "Falhou",
    passed: "Passou",
    correcting: "Corrigindo",
    unavailable: "Indisponível",
    rerunning: "Reexecutando",
    stale: "Versão anterior",
}
export function approvalBlocked(v?: Verification | null) {
    return !!v && v.status !== "passed" && v.status !== "unavailable"
}
export function canRetryDispatch(v: Verification) {
    return v.status === "failed" && (v.dispatch?.phase === "sending" || v.dispatch?.phase === "rejected")
}
export function canApprove(v: Verification, published: string | null | undefined, head: string, input?: { id: string; sha: string; force: boolean }) {
    return (
        v.sha === published &&
        head === v.sha &&
        (!input || (input.id === v.id && input.sha === v.sha)) &&
        !["stale", "correcting"].includes(v.status) &&
        ((v.status === "passed" && !!v.runId && evaluateJobs(v.expected, v.jobs, true) === "passed") || !!input?.force)
    )
}
export function evaluateJobs(expected: string[], jobs: GithubCheckRun[], completed: boolean): Verification["status"] {
    const selected = jobs.filter((j) => expected.includes(j.name))
    if (selected.some((j) => j.status !== "completed") || expected.some((name) => !selected.some((j) => j.name === name))) {
        if (!completed) return selected.some((j) => j.status !== "queued") ? "running" : "queued"
        return "failed"
    }
    return expected.length &&
        selected.length === expected.length &&
        selected.every((j) => j.conclusion === "success") &&
        ciFailureState(selected).state === "passed"
        ? "passed"
        : "failed"
}
export function failureKind(
    jobs: (GithubCheckRun & { steps?: { name: string; conclusion: string | null }[] })[],
    validationSteps?: Record<string, string>,
): Verification["kind"] {
    const failures = jobs.filter((j) => j.conclusion !== "success")
    if (
        failures.some(
            (j) =>
                j.conclusion === "startup_failure" ||
                /runner (lost|disconnected)|lost communication with the server|service unavailable|ECONNRESET|HTTP 5\d\d/i.test(j.output?.summary ?? ""),
        )
    )
        return "infrastructure"
    if (
        failures.some((j) => {
            if (j.conclusion !== "failure") return false
            const failed = j.steps?.find((step) => step.conclusion === "failure")
            if (failed && validationSteps?.[j.name]) return failed.name === validationSteps[j.name]
            return /error TS\d+|AssertionError|Test Files\s+\d+ failed|Tests\s+\d+ failed|FAIL\s+\S+\.(test|spec)\.|No test files found/i.test(
                j.output?.summary ?? "",
            )
        })
    )
        return "code"
    return "unknown"
}
