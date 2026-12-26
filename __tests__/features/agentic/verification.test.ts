import { describe, it, expect } from "vitest"
import { canApprove, evaluateJobs, failureKind, verificationSettings, type Verification } from "@/features/agentic/verification"
import { defaultCentralConfig, DEFAULT_VERIFICATION } from "@/features/agentic/schemas"
import { validationPrompt, validationPermissions } from "@/features/agentic/validation-policy"
import { ciFixDecision, ciFailureState } from "@/features/agentic/ci"

const expected = ["Vitest 1", "Vitest 2", "TypeScript"]
const jobs = expected.map((name, id) => ({ id, name, status: "completed", conclusion: "success" }))
const v: Verification = {
    id: "v",
    sha: "a".repeat(40),
    repo: "org/app",
    branch: "task",
    workflow: "ci.yml",
    status: "passed",
    expected,
    jobs,
    runId: 5,
    source: "workflow",
    startedAt: "2026-01-01",
    limit: null,
    ciFixAttempts: 0,
    retries: 0,
}
describe("CI antes da aprovação", () => {
    it.each([
        ["Testes (shard)", "No test files found", "code"],
        ["Testes (shard)", "configuração inválida", "code"],
        ["Run pnpm install --frozen-lockfile", "instalação falhou", "unknown"],
        ["Testes (shard)", "runner disconnected", "infrastructure"],
    ])("classifica a etapa %s com %s", (name, summary, kind) => {
        const job = { ...jobs[0]!, conclusion: "failure", steps: [{ name, conclusion: "failure" }], output: { summary } }
        expect(failureKind([job], { [job.name]: "Testes (shard)" })).toBe(kind)
    })
    it("herda a verificação de forma independente da correção", () => {
        const git = defaultCentralConfig("/app").git
        expect(verificationSettings({ ...git, inheritCi: false, inheritVerification: undefined, verification: undefined }).enabled).toBe(true)
        const global = { ...DEFAULT_VERIFICATION, enabled: false }
        expect(verificationSettings(git, global).enabled).toBe(false)
        expect(verificationSettings({ ...git, inheritVerification: false }, global).enabled).toBe(true)
    })
    it.each(["cancelled", "failure", "skipped", "neutral"])("bloqueia %s e matriz incompleta", (conclusion) => {
        expect(evaluateJobs(expected, [...jobs.slice(1), { ...jobs[0]!, conclusion }], true)).toBe("failed")
        expect(evaluateJobs(expected, jobs.slice(1), true)).toBe("failed")
        expect(evaluateJobs(expected, jobs.slice(1), false)).toBe("running")
    })
    it("confere versão publicada, commit, execução e autorização", () => {
        const force = { id: v.id, sha: v.sha, force: true }
        expect(canApprove(v, v.sha, v.sha)).toBe(true)
        expect(canApprove({ ...v, status: "failed" }, v.sha, v.sha)).toBe(false)
        expect(canApprove({ ...v, status: "running" }, v.sha, v.sha, force)).toBe(true)
        expect(canApprove(v, "other", v.sha, force)).toBe(false)
        expect(canApprove(v, v.sha, "other", force)).toBe(false)
        expect(canApprove({ ...v, status: "stale" }, v.sha, v.sha, force)).toBe(false)
        expect(canApprove(v, v.sha, v.sha, { ...force, id: "other" })).toBe(false)
    })
    it.each([
        ["error TS1234", "code"],
        ["Runner disconnected", "infrastructure"],
        ["unknown", "unknown"],
    ])("classifica %s", (summary, kind) => {
        const failed = [{ ...jobs[0]!, conclusion: "failure", output: { summary } }]
        expect(failureKind(failed)).toBe(kind)
        expect(
            ciFixDecision({ ...v, ciFixAttempts: 1, ciFixLimitNotified: true }, { fixCi: true, ciFixLimit: 1 }, v.sha, ciFailureState(failed).failures),
        ).toEqual({ action: "limit", notify: false })
    })
    it("aplica a política depois das instruções e mantém o commit local", () => {
        const text = validationPrompt("instruções", "implementing")
        expect(text).toContain("arquivos individuais")
        expect(text).toContain("Não faça push")
        expect(validationPermissions()).toContainEqual({ action: "bash", resource: "*vitest*--changed*", effect: "deny" })
    })
})
