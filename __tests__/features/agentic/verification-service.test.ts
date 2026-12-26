import { vi, describe, it, expect, beforeEach } from "vitest"
import { startVerification } from "@/features/agentic/server/verification-service"
import { defaultCentralConfig, DEFAULT_VERIFICATION } from "@/features/agentic/schemas"
import type { IAgenticWorkbench } from "@/lib/db/models/Agentic"
const mock = vi.hoisted(() => ({ publish: vi.fn(), request: vi.fn(), check: vi.fn(), save: vi.fn() }))
vi.mock("@/lib/db/models/Agentic", () => ({ AgenticWorkbench: { updateOne: mock.save } }))
vi.mock("@/features/agentic/server/centrals", () => ({ publishAgentic: vi.fn() }))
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
