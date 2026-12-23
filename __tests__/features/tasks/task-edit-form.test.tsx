/** @vitest-environment happy-dom */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { EpicSummaryDto } from "@/features/epics/types"
import type { TaskDetailDto } from "@/features/tasks/types"

const mocks = vi.hoisted(() => ({ update: vi.fn() }))

vi.mock("framer-motion", async () => (await import("../../helpers/framer-motion")).framerMotionMock())
vi.mock("@/features/github/hooks/useGithub", () => ({ useGithubRepoIndex: () => new Map() }))
vi.mock("@/features/repository-recency/hooks", () => ({ useOwnerRepoRecents: () => ({ recents: [], record: vi.fn() }) }))
vi.mock("@/features/tasks/hooks/useTasks", () => ({ useUpdateTask: () => ({ mutateAsync: mocks.update, isPending: false }) }))

import { EpicsContext } from "@/features/epics/components/EpicsProvider"
import { TaskEditForm } from "@/features/tasks/components/detail/TaskEditForm"

const project = { id: "a".repeat(24), name: "Portal", repo: "o/portal", sigla: "POR" }
const epic = (digit: string, code: string, title: string) => ({ id: digit.repeat(24), code, title, status: "active", color: "#8000ff", icon: "target", columnKey: null }) as unknown as EpicSummaryDto
const ONE = epic("1", "POR-1", "Editor novo")
const TWO = epic("2", "POR-2", "Relatórios")

const task = (epicId: string | null) =>
    ({ id: "t1", code: "POR-9", columnId: "todo", order: 0, title: "Existente", taskType: null, priority: "low", archived: false, project, epicId, createdAt: null, updatedAt: null, description: "x", technicalSpec: null, comments: [], history: [], timeLogs: [], totalTimeLogged: 0 }) as unknown as TaskDetailDto

function show(epicId: string | null) {
    const onClose = vi.fn()
    const epics = [ONE, TWO]
    render(
        <EpicsContext.Provider value={{ epics, byId: new Map(epics.map((item) => [item.id, item])), byColumn: new Map(), blocks: {}, available: new Set() }}>
            <TaskEditForm task={task(epicId)} projects={[project]} columns={[]} onClose={onClose} />
        </EpicsContext.Provider>,
    )
    return onClose
}
const pick = async (name: RegExp) => {
    fireEvent.click(document.getElementById("task-epic")!)
    fireEvent.click(await screen.findByRole("option", { name }))
}
const save = () => fireEvent.submit(document.getElementById("task-epic")!.closest("form")!)

beforeEach(() => {
    vi.clearAllMocks()
    mocks.update.mockResolvedValue({})
})
afterEach(cleanup)

describe("trocar o épico na edição da tarefa", () => {
    it("pede a confirmação e envia o épico de origem mostrado", async () => {
        const onClose = show(ONE.id)
        await pick(/POR-2/)
        save()
        const dialog = await screen.findByRole("alertdialog")
        expect(dialog.textContent).toContain("Transferir POR-9 para o épico POR-2?")
        expect(dialog.textContent).toContain("Ela já faz parte de POR-1")
        expect(mocks.update).not.toHaveBeenCalled()
        fireEvent.click(within(dialog).getByRole("button", { name: "Transferir e salvar" }))
        await waitFor(() => expect(onClose).toHaveBeenCalled())
        expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({ body: expect.objectContaining({ epicId: TWO.id, transferFrom: ONE.id }) }))
    })

    it("recusar a confirmação não salva nada e mantém o formulário aberto", async () => {
        const onClose = show(ONE.id)
        await pick(/POR-2/)
        save()
        fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Voltar" }))
        await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
        expect(mocks.update).not.toHaveBeenCalled()
        expect(onClose).not.toHaveBeenCalled()
        expect(screen.getByDisplayValue("Existente")).toBeTruthy()
    })

    it("entrar no primeiro épico ou sair dele salva direto", async () => {
        show(null)
        await pick(/POR-2/)
        save()
        await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1))
        cleanup()
        show(ONE.id)
        await pick(/Sem épico/)
        save()
        await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(2))
        for (const [call] of mocks.update.mock.calls) expect(call.body).not.toHaveProperty("transferFrom")
    })
})
