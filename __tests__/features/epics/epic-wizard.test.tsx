/** @vitest-environment happy-dom */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ConversionCandidateDto, ConversionPreviewDto, EpicOperationDto } from "@/features/epics/types"
import { addChildren, emptyDraft, EPIC_DRAFT_STORAGE_KEY, newChild, type EpicDraft } from "@/features/epics/wizard-draft"

const mocks = vi.hoisted(() => ({ push: vi.fn(), start: vi.fn(), resume: vi.fn(), operation: { data: undefined as unknown, isError: false, error: null as unknown, refetch: vi.fn() }, subIssues: vi.fn() }))

vi.mock("framer-motion", async () => (await import("../../helpers/framer-motion")).framerMotionMock())
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }))
vi.mock("@/features/epics/hooks/useEpicOperation", () => ({
    useEpicOperation: () => mocks.operation,
    useSubIssues: mocks.subIssues,
    useEpicOperationMutations: () => ({ start: { mutateAsync: mocks.start, isPending: false }, resume: { mutate: mocks.resume, isPending: false } }),
}))
vi.mock("@/features/epics/components/wizard/IdentityStep", () => ({ IdentityStep: () => <p>Etapa de identificação</p> }))
vi.mock("@/features/epics/components/wizard/ConvertIdentityStep", () => ({ ConvertIdentityStep: () => <p>Etapa da conversão</p> }))

import { EpicWizard } from "@/features/epics/components/wizard/EpicWizard"

const KEY = "11111111-1111-4111-8111-111111111111"
const PROJECT = { id: "a".repeat(24), name: "Opex", repo: "nandobfer/opex", sigla: "OPE" }

function draft(patch: Partial<EpicDraft> = {}): EpicDraft {
    const base = emptyDraft(KEY)
    return { ...base, identity: { ...base.identity, title: "Novo editor", projectId: PROJECT.id, columnName: "Novo editor" }, ...patch }
}
const store = (value: EpicDraft) => window.localStorage.setItem(EPIC_DRAFT_STORAGE_KEY, JSON.stringify(value))
const stored = () => JSON.parse(window.localStorage.getItem(EPIC_DRAFT_STORAGE_KEY)!) as EpicDraft | null
const show = (preview?: ConversionPreviewDto) => render(<EpicWizard storageKey={EPIC_DRAFT_STORAGE_KEY} createDraft={() => emptyDraft(KEY)} projects={[PROJECT]} tasks={[]} preview={preview} />)
const operation = (patch: Partial<EpicOperationDto>): EpicOperationDto => ({
    key: KEY,
    kind: "create",
    status: "done",
    epicTaskId: "e".repeat(24),
    epicCode: "OPE-300",
    items: [{ key: "epic", label: "Novo editor", status: "done", taskId: "e".repeat(24), error: null }],
    error: null,
    running: false,
    ...patch,
})

beforeEach(() => {
    window.localStorage.clear()
    vi.clearAllMocks()
    mocks.operation.data = undefined
    mocks.operation.isError = false
    mocks.subIssues.mockReturnValue({ data: undefined, isFetching: false, isError: false, error: null, refetch: vi.fn() })
})
afterEach(cleanup)

describe("assistente de épicos", () => {
    it("não avança com a identificação incompleta", async () => {
        show()
        expect((await screen.findByRole("button", { name: /Continuar/ })).hasAttribute("disabled")).toBe(true)
        expect(screen.getByRole("button", { name: "Etapa 2: Entregas" }).hasAttribute("disabled")).toBe(true)
    })

    it("retoma o rascunho salvo e acrescenta entregas com Enter", async () => {
        store(draft({ step: 1 }))
        show()
        const input = await screen.findByLabelText("Nova entrega")
        fireEvent.change(input, { target: { value: "Modelos e regras" } })
        fireEvent.keyDown(input, { key: "Enter" })
        await waitFor(() => expect(stored()?.children).toHaveLength(1))
        expect(stored()?.children[0]).toMatchObject({ kind: "new", title: "Modelos e regras" })
        expect((screen.getByLabelText("Título da entrega") as HTMLInputElement).value).toBe("Modelos e regras")
    })

    it("revisa tudo antes de gravar e envia o pedido com a chave do rascunho", async () => {
        const base = addChildren(draft({ step: 3 }), [newChild("nova-1", "Modelos"), newChild("nova-2", "Tela")])
        store({ ...base, dependencies: [{ blocked: "nova-2", blocker: "item:nova-1" }] })
        mocks.start.mockResolvedValue(operation({}))
        show()
        const list = await screen.findByRole("region", { name: "Entregas na ordem" })
        expect(within(list).getByText("Depende de Modelos")).toBeTruthy()
        expect(mocks.start).not.toHaveBeenCalled()
        fireEvent.click(screen.getByRole("button", { name: "Criar épico" }))
        await waitFor(() => expect(stored()?.submitted).toBe(true))
        expect(mocks.start).toHaveBeenCalledWith({ kind: "create", input: expect.objectContaining({ key: KEY, title: "Novo editor", dependencies: [{ blocked: "nova-2", blocker: "item:nova-1" }] }) })
    })

    it("traz as sub-issues de uma issue, com busca, escolha e revisão dos vínculos", async () => {
        const sub = (number: number, title: string, patch: Partial<ConversionCandidateDto> = {}): ConversionCandidateDto => ({
            key: `cand-${number}`,
            task: null,
            issue: { repo: "o/app", number, title, state: "open", url: `https://github.com/o/app/issues/${number}` } as ConversionCandidateDto["issue"],
            title,
            projectName: "Opex",
            columnName: null,
            concluded: false,
            alias: null,
            origins: ["sub-issue"] as unknown as ConversionCandidateDto["origins"],
            selected: true,
            currentEpic: null,
            conflict: null,
            githubParent: "o/app#40",
            dependencies: [],
            ...patch,
        })
        const data = {
            issue: { repo: "o/app", number: 40, title: "Organizador" },
            candidates: [sub(41, "Modelos"), sub(42, "Tela", { dependencies: [{ blocker: "item:cand-41", label: "o/app#41", sources: ["github"] }] as ConversionCandidateDto["dependencies"] }), sub(43, "Fora do Opex", { selected: false, conflict: "O repositório não está vinculado a um projeto" })],
            warnings: ["A lista pode estar incompleta"],
        }
        mocks.subIssues.mockImplementation((issue: string | null) => ({ data: issue ? data : undefined, isFetching: false, isError: false, error: null, refetch: vi.fn() }))
        store(draft({ step: 1 }))
        show()
        const input = await screen.findByLabelText("Trazer as sub-issues de uma issue")
        fireEvent.change(input, { target: { value: "sem número" } })
        fireEvent.keyDown(input, { key: "Enter" })
        expect(screen.getByText("Informe dono/repo#123 ou a URL da issue")).toBeTruthy()
        fireEvent.change(input, { target: { value: "https://github.com/o/app/issues/40" } })
        fireEvent.keyDown(input, { key: "Enter" })
        expect(mocks.subIssues).toHaveBeenLastCalledWith("o/app#40")
        expect(screen.getByText("A lista pode estar incompleta")).toBeTruthy()
        expect(screen.getByText("Depende de o/app#41")).toBeTruthy()
        expect(screen.getByRole("checkbox", { name: "Incluir o/app#43" }).hasAttribute("disabled")).toBe(true)

        fireEvent.change(screen.getByLabelText("Buscar nas sub-issues"), { target: { value: "Tela" } })
        await waitFor(() => expect(screen.queryByRole("checkbox", { name: "Incluir o/app#41" })).toBeNull())
        fireEvent.change(screen.getByLabelText("Buscar nas sub-issues"), { target: { value: "" } })
        fireEvent.click(await screen.findByRole("button", { name: /Incluir 2 disponíveis/ }))
        await waitFor(() => expect(stored()?.children.map((child) => child.key)).toEqual(["cand-41", "cand-42"]))
        expect(stored()?.dependencies).toEqual([{ blocked: "cand-42", blocker: "item:cand-41" }])

        cleanup()
        store({ ...stored()!, step: 3 })
        show()
        const moving = await screen.findByRole("region", { name: "Sub-issues que mudam de pai" })
        expect(within(moving).getAllByText("deixa de ser sub-issue de o/app#40")).toHaveLength(2)
    })

    it("dependência em ciclo impede chegar à revisão", async () => {
        const base = addChildren(draft({ step: 3 }), [newChild("nova-1", "Modelos"), newChild("nova-2", "Tela")])
        store({ ...base, dependencies: [{ blocked: "nova-2", blocker: "item:nova-1" }, { blocked: "nova-1", blocker: "item:nova-2" }] })
        show()
        expect((await screen.findByRole("alert")).textContent).toContain("ciclo")
        expect(screen.queryByRole("button", { name: "Criar épico" })).toBeNull()
    })

    it("a falha parcial mostra o item com erro e continua a mesma operação", async () => {
        store(draft({ submitted: true }))
        mocks.operation.data = operation({ status: "failed", error: "1 item não foi concluído", items: [...operation({}).items, { key: "child:nova-1", label: "Modelos", status: "failed", taskId: null, error: "GitHub indisponível" }] })
        show()
        expect(await screen.findByText("GitHub indisponível")).toBeTruthy()
        // O épico já existe: o pedido não pode mais ser editado.
        expect(screen.queryByRole("button", { name: "Voltar à revisão" })).toBeNull()
        fireEvent.click(screen.getByRole("button", { name: /Tentar novamente/ }))
        expect(mocks.resume).toHaveBeenCalledWith(KEY)
    })

    it("concluída, abre o épico e limpa o rascunho", async () => {
        store(draft({ submitted: true }))
        mocks.operation.data = operation({})
        show()
        fireEvent.click(await screen.findByRole("button", { name: "Abrir épico" }))
        expect(mocks.push).toHaveBeenCalledWith("/tarefas/ope-300")
        expect(stored()).toBeNull()
    })

    it("conversão com impedimento não pode ser confirmada", async () => {
        store(draft({ step: 3 }))
        show({ task: { id: "f".repeat(24), code: "OPE-271", title: "Épicos", columnId: "todo", archived: false, isEpic: false }, issue: null, projectId: PROJECT.id, projectName: "Opex", suggestion: { color: "#8000ff", icon: "target", columnName: "Épicos", column: { mode: "new" }, concluded: false }, columns: [], candidates: [], blockers: {}, problems: ["OPE-271 tem uma mesa não concluída"], warnings: [] })
        expect((await screen.findByRole("button", { name: "Converter em épico" })).hasAttribute("disabled")).toBe(true)
    })
})
