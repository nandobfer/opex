import { vi, describe, it, expect, beforeEach } from "vitest"
import { startVerification } from "@/features/agentic/server/verification-service"
import { defaultCentralConfig, DEFAULT_VERIFICATION } from "@/features/agentic/schemas"
import type { IAgenticWorkbench } from "@/lib/db/models/Agentic"
const mock = vi.hoisted(() => ({ publish: vi.fn(), request: vi.fn(), check: vi.fn(), save: vi.fn() }))
vi.mock("@/lib/db/models/Agentic", () => ({ AgenticWorkbench: { updateOne: mock.save } }))
vi.mock("@/features/agentic/server/centrals", () => ({ publishAgentic: vi.fn() }))
vi.mock("@/features/agentic/server/settings", () => ({ loadAgenticSettings: vi.fn() }))
vi.mock("@/lib/db", () => ({dbConnect:vi.fn()}))
vi.mock("@/features/github/client", () => ({ githubRequest: mock.request }))
vi.mock("@/features/agentic/server/verification-branch", () => ({ cleanHead: async () => "a".repeat(40), contract: mock.check, publishBranch: mock.publish }))
const config = defaultCentralConfig("/app")
const start = (doc: IAgenticWorkbench, attempt?: string) => startVerification(doc, config, DEFAULT_VERIFICATION, "org/app", 2, attempt)
let doc: IAgenticWorkbench
beforeEach(() => {
    vi.clearAllMocks()
    mock.save.mockResolvedValue({ modifiedCount: 1 })
    mock.check.mockResolvedValue({ ref: "main", revision: "abc", expected: ["Tests", "Types"] })
    mock.request.mockResolvedValue({ workflow_run_id: 7 })
    doc = { _id: "id", stage: "building", branch: "feat/abc", worktreePath: "/app/task" } as unknown as IAgenticWorkbench
})
describe("reserva da verificação", () => {
    it("retoma a reserva persistida antes do POST e confirma uma única execução", async () => {
        mock.save.mockResolvedValueOnce({ modifiedCount: 1 }).mockResolvedValueOnce({ modifiedCount: 0 })
        await start(doc)
        expect(doc.verification?.dispatch?.phase).toBe("reserved")
        expect(mock.request).not.toHaveBeenCalled()
        const resumed = structuredClone(doc)
        await start(resumed)
        await start(resumed)
        expect(resumed.verification).toMatchObject({ runId: 7, dispatch: { phase: "confirmed" } })
        expect(mock.request).toHaveBeenCalledTimes(1)
    })
    it("permite recuperar uma recusa definitiva no mesmo SHA", async () => {
        mock.request.mockRejectedValueOnce(Object.assign(new Error(), { code: "FORBIDDEN" }))
        await start(doc)
        expect(doc.verification).toMatchObject({ status: "failed", dispatch: { phase: "rejected" } })
        await start(doc)
        expect(doc.verification?.runId).toBe(7)
    })
    it("recupera o disparo tardio sem outro POST ao pedir nova prévia", async () => {
        mock.request.mockRejectedValueOnce(new Error("timeout"))
        await start(doc)
        const v = doc.verification!
        v.status = "failed"
        mock.request.mockResolvedValueOnce({
            workflow_runs: [
                { id: 9, path: `.github/workflows/${v.workflow}`, event: "workflow_dispatch", head_sha: v.sha, head_branch: v.branch, created_at: v.startedAt },
            ],
        })
        await start(doc)
        expect(doc.verification).toMatchObject({ runId: 9, dispatch: { phase: "confirmed" } })
        expect(mock.request.mock.calls.filter(([, opts]) => opts?.method === "POST")).toHaveLength(1)
    })
    it("recusa a segunda suíte quando não há reconstrução exclusiva da imagem", async () => {
        mock.check.mockResolvedValueOnce({
            ref: "main",
            revision: "abc",
            expected: ["Tests", "Types"],
            imageOnly: false,
            complement: { workflow: "types.yml", name: "Types" },
        })
        await start(doc, "one")
        Object.assign(doc.verification!, { runId: 11, status: "running" })
        await expect(start(doc, "two")).rejects.toThrow("reconstruir só a imagem")
        doc.verification!.status='passed'
        expect(await start(doc,'two')).toBe(`recover:11:one:${'a'.repeat(40)}`)
        expect(mock.request).toHaveBeenCalledTimes(1)
        expect(doc.verification).toMatchObject({ runId: 11, status: "passed" })
    })
    it("publica e dispara uma única vez mesmo com reconstrução", async () => {
        await start(doc)
        await start(doc)
        expect(mock.publish).toHaveBeenCalledTimes(1)
        expect(mock.request).toHaveBeenCalledTimes(1)
        expect(doc.verification?.runId).toBe(7)
    })
    it("prévia remota delega o disparo ao script e reutiliza o resultado", async () => {
        expect(await start(doc, "one")).toBe("integrated")
        expect(await start(doc, "two")).toBe("image")
        expect(mock.request).not.toHaveBeenCalled()
    })
    it("recusa antes do push se incompatível ou se outra reserva venceu", async () => {
        mock.save.mockResolvedValueOnce({ modifiedCount: 0 })
        await expect(start(doc)).rejects.toThrow("reserva")
        mock.check.mockResolvedValueOnce(null)
        await start(doc)
        expect(doc.verification?.status).toBe("unavailable")
        expect(mock.publish).not.toHaveBeenCalled()
    })
    it("reconcilia sem segundo disparo após perda da resposta", async () => {
        mock.request.mockRejectedValueOnce(new Error("timeout"))
        await start(doc)
        await start(doc)
        expect(mock.request).toHaveBeenCalledTimes(1)
        expect(doc.verification?.message).toContain("sem confirmação")
    })
})
