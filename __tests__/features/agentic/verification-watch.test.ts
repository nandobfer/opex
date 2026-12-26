import { vi, describe, it, expect, beforeEach } from "vitest"
import { rerun, watchVerifications } from "@/features/agentic/server/verification-watch"
import type { IAgenticWorkbench } from '@/lib/db/models/Agentic'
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
    it('reconfere reexecução tardia antes da nova tentativa manual',async()=>{
        Object.assign(doc.verification,{status:'failed',kind:'infrastructure',runId:4,runAttempt:1,retries:1,reruns:[{id:4,attempt:1,sentAt:'2026-01-01'}]})
        m.request.mockReset().mockResolvedValue({...run,run_attempt:2})
        await rerun(doc as unknown as IAgenticWorkbench,doc.verification)
        expect(m.request).toHaveBeenCalledTimes(1)
        expect(m.request).toHaveBeenCalledWith('/repos/org/app/actions/runs/4')
        expect(doc.verification).toMatchObject({status:'rerunning',retries:1})
    })
    it("encerra a espera por um POST sem resposta e sem execução depois do prazo", async () => {
        doc.verification.dispatch = { phase: "sending", at: new Date(Date.now() - 181000).toISOString(), ref: "main", revision: "abc" }
        m.request.mockReset().mockResolvedValueOnce({ workflow_runs: [] })
        await watchVerifications()
        expect(doc.verification).toMatchObject({ status: "failed", kind: "unknown" })
        expect(m.request).toHaveBeenCalledTimes(1)
    })
    it("retoma o envio da reexecução reservada antes do POST uma única vez", async () => {
        Object.assign(doc.verification, { status: "rerunning", runId: 4, runAttempt: 1, retries: 1, reruns: [{ id: 4, attempt: 1 }] })
        m.request.mockReset().mockResolvedValue(run)
        await watchVerifications()
        await watchVerifications()
        expect(m.request.mock.calls.filter(([, opts]) => opts?.method === "POST")).toHaveLength(1)
        expect(doc.verification.reruns?.[0]?.sentAt).toBeTruthy()
    })
    it("recupera a resposta perdida pelo avanço da tentativa, sem repetir POST", async () => {
        m.logs.mockResolvedValue("runner disconnected")
        m.request.mockRejectedValueOnce(new Error("timeout"))
        await watchVerifications()
        expect(doc.verification.status).toBe("rerunning")
        m.request
            .mockResolvedValueOnce({ ...run, run_attempt: 2 })
            .mockResolvedValueOnce({ jobs: [{ id: 15, name: "Types", status: "completed", conclusion: "success", run_attempt: 2 }] })
        await watchVerifications()
        expect(doc.verification).toMatchObject({ status: "passed", runAttempt: 2 })
        expect(m.request.mock.calls.filter(([, opts]) => opts?.method === "POST")).toHaveLength(1)
    })
    it("libera tentativa manual se a tentativa não avançar", async () => {
        Object.assign(doc.verification, {
            status: "rerunning",
            runId: 4,
            runAttempt: 1,
            retries: 1,
            reruns: [{ id: 4, attempt: 1, sentAt: new Date(Date.now() - 181000).toISOString() }],
        })
        m.request.mockReset().mockResolvedValue(run)
        await watchVerifications()
        expect(doc.verification).toMatchObject({ status: "failed", kind: "infrastructure", retries: 1 })
        expect(m.request).toHaveBeenCalledTimes(1)
    })
    it("aciona o CI quando a imagem também falha, apenas após o build parar", async () => {
        Object.assign(doc, { stage: "building", runState: "running", failedImageVerification: "check" })
        m.logs.mockResolvedValue("error TS2345")
        await watchVerifications()
        expect(m.fix).not.toHaveBeenCalled()
        doc.runState = "failed"
        await watchVerifications()
        expect(m.fix).toHaveBeenCalledWith("wb", "check")
    })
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
