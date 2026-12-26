import { vi, describe, it, expect, beforeEach } from "vitest"
import { watchVerifications } from "@/features/agentic/server/verification-watch"
import { defaultCentralConfig, DEFAULT_AGENTIC_SETTINGS } from "@/features/agentic/schemas"
import type { Verification } from "@/features/agentic/verification"
const m = vi.hoisted(() => ({ request: vi.fn(), logs: vi.fn(), fix: vi.fn(), save: vi.fn(), read: vi.fn() }))
vi.mock("@/lib/db", () => ({ dbConnect: vi.fn() }))
vi.mock("@/lib/instance", () => ({ isPreviewInstance: () => false }))
vi.mock("@/lib/db/models/Agentic", () => ({ AgenticWorkbench: { find: () => ({ lean: m.read }) } }))
vi.mock("@/features/github/client", () => ({ githubRequest: m.request, githubRequestText: m.logs }))
vi.mock("@/features/agentic/server/verification-service", () => ({ saveVerification: m.save }))
vi.mock("@/features/agentic/server/centrals", () => ({ loadCentral: async () => ({ config: defaultCentralConfig("/app") }) }))
vi.mock("@/features/agentic/server/settings", () => ({ loadAgenticSettings: async () => ({ settings: DEFAULT_AGENTIC_SETTINGS }) }))
vi.mock("@/features/agentic/server/workflow", () => ({ fixVerification: m.fix }))
const sha = "a".repeat(40)
const run = {
    id: 4,
    run_attempt: 1,
    path: ".github/workflows/ci.yml",
    event: "workflow_dispatch",
    head_sha: sha,
    head_branch: "task",
    created_at: "2026-01-02",
    status: "completed",
}
let doc: { _id: string; stage: string; runState: string; verification: Verification }
beforeEach(() => {
    vi.resetAllMocks()
    doc = {
        _id: "wb",
        stage: "preview",
        runState: "idle",
        verification: {
            id: "check",
            sha,
            repo: "org/app",
            branch: "task",
            source: "workflow",
            workflow: "ci.yml",
            expected: ["Types"],
            startedAt: "2026-01-01",
            jobs: [],
            status: "queued",
            limit: null,
            ciFixAttempts: 0,
            retries: 0,
        },
    }
    m.read.mockResolvedValue([doc])
    m.save.mockImplementation((row, next) => {
        row.verification = next
        return true
    })
    m.request
        .mockResolvedValueOnce({ workflow_runs: [run] })
        .mockResolvedValueOnce({ jobs: [{ id: 14, name: "Types", status: "completed", conclusion: "failure" }] })
})
describe("retomada do CI", () => {
    it("exige evidência do workflow complementar e reexecuta só o TypeScript", async () => {
        Object.assign(doc.verification, {
            expected: ["Tests", "Types"],
            source: "preview",
            attempt: "abc",
            complement: { workflow: "types.yml", name: "Types", startedAt: "2026-01-01" },
        })
        m.request
            .mockReset()
            .mockResolvedValueOnce({ workflow_runs: [{ ...run, display_title: "preview-abc", head_sha: "main" }] })
            .mockResolvedValueOnce({ workflow_runs: [{ ...run, id: 8, path: ".github/workflows/types.yml" }] })
            .mockResolvedValueOnce({ jobs: [{ id: 1, name: "Tests", status: "completed", conclusion: "success" }] })
            .mockResolvedValueOnce({ jobs: [{ id: 2, name: "Types", status: "completed", conclusion: "failure" }] })
        m.logs.mockResolvedValue("runner disconnected")
        await watchVerifications()
        expect(doc.verification.complement?.runId).toBe(8)
        expect(m.request).toHaveBeenCalledTimes(5)
        expect(m.request).toHaveBeenLastCalledWith("/repos/org/app/actions/runs/8/rerun-failed-jobs", { method: "POST" })
    })
    it("não corrige após perder a disputa de gravação", async () => {
        m.logs.mockResolvedValue("AssertionError")
        m.save.mockResolvedValueOnce(false)
        await watchVerifications()
        expect(m.fix).not.toHaveBeenCalled()
    })
    it("recupera execução e corrige com evidência sanitizada", async () => {
        m.logs.mockResolvedValue("error TS1234\ntoken=privado")
        await watchVerifications()
        expect(doc.verification).toMatchObject({ runId: 4, status: "failed", kind: "code" })
        expect(JSON.stringify(doc)).not.toContain("privado")
        expect(m.fix).toHaveBeenCalledWith("wb", "check")
    })
    it("aguarda o build antes da correção", async () => {
        doc.stage = "building"
        m.logs.mockResolvedValue("error TS2345")
        await watchVerifications()
        expect(doc.verification.waitingFix).toBe(true)
        expect(m.fix).not.toHaveBeenCalled()
    })
    it("reexecuta infraestrutura sem agente", async () => {
        m.logs.mockResolvedValue("runner disconnected")
        await watchVerifications()
        expect(doc.verification).toMatchObject({ status: "rerunning", retries: 1, ciFixAttempts: 0 })
        expect(m.request).toHaveBeenLastCalledWith(expect.stringContaining("rerun-failed-jobs"), { method: "POST" })
        expect(m.fix).not.toHaveBeenCalled()
    })
    it("ignora execuções de outro commit", async () => {
        doc.verification.sha = "b".repeat(40)
        await watchVerifications()
        expect(doc.verification.runId).toBeUndefined()
        expect(m.fix).not.toHaveBeenCalled()
    })
})
