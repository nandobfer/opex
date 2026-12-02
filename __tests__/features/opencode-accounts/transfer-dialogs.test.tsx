/** @vitest-environment happy-dom */
import React from "react"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { framerMotionMock } from "../../helpers/framer-motion"
import type { OpencodeImportItemDto } from "@/features/opencode-accounts/types"

type Callbacks = { onSuccess?: (data: unknown) => void; onError?: (error: unknown) => void }

const mocks = vi.hoisted(() => ({
    exportState: { data: undefined as unknown, isPending: false, isIdle: false, isError: false, error: null as unknown },
    exportMutate: vi.fn(),
    previewPending: false,
    previewMutate: vi.fn(),
    importMutate: vi.fn(),
    toastSuccess: vi.fn(),
    toastWarning: vi.fn(),
    toastError: vi.fn(),
}))

vi.mock("framer-motion", () => framerMotionMock())
vi.mock("sonner", () => ({ toast: { success: mocks.toastSuccess, warning: mocks.toastWarning, error: mocks.toastError } }))
vi.mock("@/features/opencode-accounts/hooks/useOpencodeAccountsTransfer", () => ({
    useExportOpencodeAccounts: () => ({ ...mocks.exportState, mutate: mocks.exportMutate, reset: vi.fn() }),
    usePreviewOpencodeImport: () => ({ mutate: mocks.previewMutate, reset: vi.fn(), isPending: mocks.previewPending }),
    useImportOpencodeAccounts: () => ({ mutate: mocks.importMutate, reset: vi.fn(), isPending: false }),
    importFailureResult: (error: { details?: unknown }) => error.details ?? null,
}))

import { ExportAccountsDialog } from "@/features/opencode-accounts/components/ExportAccountsDialog"
import { ImportAccountsDialog } from "@/features/opencode-accounts/components/ImportAccountsDialog"

const SECRET = "sk-ant-SEGREDO"
const entries = [
    { id: "cred_a", integrationID: "anthropic", label: "Pessoal", active: true, value: { type: "key", key: SECRET } },
    { id: "cred_b", integrationID: "openai", label: "ChatGPT", active: false, value: { type: "oauth", methodID: "chatgpt", refresh: "r", access: "a", expires: 10 } },
    { id: "cred_c", integrationID: "anthropic", label: "Trabalho", active: false, value: { type: "key", key: "sk-c" } },
]
const items: OpencodeImportItemDto[] = [
    { key: 0, id: "cred_a", integrationId: "anthropic", providerName: "Anthropic", label: "Pessoal", method: "key", methodLabel: "Chave de API", status: "update", note: null, existingLabel: null, changes: ["chave"], expiresAt: null, currentExpiresAt: null, renewable: false },
    { key: 1, id: "cred_b", integrationId: "openai", providerName: "OpenAI", label: "ChatGPT", method: "oauth", methodLabel: "ChatGPT Plus/Pro", status: "new", note: null, existingLabel: null, changes: [], expiresAt: Date.now() + 3 * 86_400_000, currentExpiresAt: Date.now() - 7_200_000, renewable: true },
    { key: 2, id: "cred_c", integrationId: "anthropic", providerName: "Anthropic", label: "Trabalho", method: "key", methodLabel: "Chave de API", status: "unchanged", note: "Já está igual no OpenCode", existingLabel: null, changes: [], expiresAt: null, currentExpiresAt: null, renewable: false },
]

beforeEach(() => {
    vi.clearAllMocks()
    mocks.exportState = { data: undefined, isPending: false, isIdle: false, isError: false, error: null }
    mocks.previewPending = false
    mocks.previewMutate.mockImplementation((_entries: unknown, callbacks: Callbacks) => callbacks.onSuccess?.(items))
})
afterEach(cleanup)

describe("Exportar contas", () => {
    it("pede o JSON ao abrir e mostra carregando", () => {
        mocks.exportState = { ...mocks.exportState, isPending: true }
        render(<ExportAccountsDialog open onOpenChange={vi.fn()} />)
        expect(mocks.exportMutate).toHaveBeenCalledTimes(1)
        expect(screen.getByLabelText("Carregando o JSON")).toBeTruthy()
        expect((screen.getByRole("button", { name: /Copiar/ }) as HTMLButtonElement).disabled).toBe(true)
    })

    it("falha mostra o erro em pt-BR e nenhum JSON", () => {
        mocks.exportState = { ...mocks.exportState, isError: true, error: new Error("x") }
        render(<ExportAccountsDialog open onOpenChange={vi.fn()} />)
        expect(screen.getByText("Não foi possível exportar as contas")).toBeTruthy()
        expect(screen.queryByLabelText("JSON das contas do OpenCode")).toBeNull()
        expect((screen.getByRole("button", { name: /Copiar/ }) as HTMLButtonElement).disabled).toBe(true)
    })

    it("mostra o JSON e Copiar usa a área de transferência", async () => {
        const writeText = vi.fn(async () => undefined)
        Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true })
        mocks.exportState = { ...mocks.exportState, data: { json: '[{"id":"cred_a"}]', count: 1, providers: ["anthropic"] } }
        render(<ExportAccountsDialog open onOpenChange={vi.fn()} />)
        expect((screen.getByLabelText("JSON das contas do OpenCode") as HTMLTextAreaElement).value).toBe('[{"id":"cred_a"}]')
        expect(screen.getByText(/Contém chaves e tokens/)).toBeTruthy()
        fireEvent.click(screen.getByRole("button", { name: /Copiar/ }))
        await waitFor(() => expect(writeText).toHaveBeenCalledWith('[{"id":"cred_a"}]'))
        expect(await screen.findByRole("button", { name: /Copiado/ })).toBeTruthy()
    })
})

const submit = () => screen.getByRole("button", { name: /Importar \d+ conta/ }) as HTMLButtonElement

const pasteAndRead = (text: string) => {
    fireEvent.click(screen.getByRole("radio", { name: "Colar texto" }))
    fireEvent.change(screen.getByLabelText("JSON das contas a importar"), { target: { value: text } })
    fireEvent.click(screen.getByRole("button", { name: "Ler contas" }))
}

describe("Importar contas", () => {
    it("JSON inválido mostra o erro e não consulta o servidor", () => {
        render(<ImportAccountsDialog open onOpenChange={vi.fn()} />)
        pasteAndRead('[{"id": "x"}')
        expect(screen.getByRole("alert").textContent).toMatch(/JSON/)
        expect(mocks.previewMutate).not.toHaveBeenCalled()
    })

    it("lista vazia mostra o estado vazio", () => {
        render(<ImportAccountsDialog open onOpenChange={vi.fn()} />)
        pasteAndRead("[]")
        expect(screen.getByText("Nenhuma conta no arquivo")).toBeTruthy()
        expect(mocks.previewMutate).not.toHaveBeenCalled()
    })

    it("lê o arquivo .json enviado", async () => {
        render(<ImportAccountsDialog open onOpenChange={vi.fn()} />)
        const file = new File([JSON.stringify(entries)], "contas.json", { type: "application/json" })
        fireEvent.change(screen.getByLabelText("Escolher o arquivo JSON das contas"), { target: { files: [file] } })
        await waitFor(() => expect(mocks.previewMutate).toHaveBeenCalledTimes(1))
        expect(await screen.findByText("ChatGPT")).toBeTruthy()
    })

    it("arquivo que não é .json é recusado sem consultar o servidor", async () => {
        render(<ImportAccountsDialog open onOpenChange={vi.fn()} />)
        const file = new File(["x"], "contas.txt", { type: "text/plain" })
        fireEvent.change(screen.getByLabelText("Escolher o arquivo JSON das contas"), { target: { files: [file] } })
        expect((await screen.findByRole("alert")).textContent).toMatch(/Envie um arquivo \.json/)
        expect(mocks.previewMutate).not.toHaveBeenCalled()
    })

    it("arquivo com lista vazia seguido de arquivo inválido mostra só o erro e limpa o texto anterior", async () => {
        render(<ImportAccountsDialog open onOpenChange={vi.fn()} />)
        const input = () => screen.getByLabelText("Escolher o arquivo JSON das contas")
        fireEvent.change(input(), { target: { files: [new File(["[]"], "vazio.json", { type: "application/json" })] } })
        expect(await screen.findByText("Nenhuma conta no arquivo")).toBeTruthy()
        fireEvent.change(input(), { target: { files: [new File(["x"], "contas.txt", { type: "text/plain" })] } })
        expect((await screen.findByRole("alert")).textContent).toMatch(/Envie um arquivo \.json/)
        expect(screen.queryByText("Nenhuma conta no arquivo")).toBeNull()
        fireEvent.click(screen.getByRole("radio", { name: "Colar texto" }))
        expect((screen.getByLabelText("JSON das contas a importar") as HTMLTextAreaElement).value).toBe("")
        expect(mocks.previewMutate).not.toHaveBeenCalled()
    })

    it("enquanto o servidor compara, mostra o skeleton da revisão", () => {
        mocks.previewPending = true
        render(<ImportAccountsDialog open onOpenChange={vi.fn()} />)
        expect(screen.getByTestId("import-review-skeleton")).toBeTruthy()
    })

    it("Voltar mantém o texto; fechar e reabrir começa do zero", () => {
        const { rerender } = render(<ImportAccountsDialog open onOpenChange={vi.fn()} />)
        pasteAndRead(JSON.stringify(entries))
        fireEvent.click(screen.getByRole("button", { name: /Voltar/ }))
        expect((screen.getByLabelText("JSON das contas a importar") as HTMLTextAreaElement).value).toBe(JSON.stringify(entries))
        fireEvent.click(screen.getByRole("button", { name: "Ler contas" }))
        fireEvent.click(screen.getByRole("button", { name: "Cancelar" }))
        rerender(<ImportAccountsDialog open={false} onOpenChange={vi.fn()} />)
        rerender(<ImportAccountsDialog open onOpenChange={vi.fn()} />)
        expect(screen.queryByText("Pessoal")).toBeNull()
        expect(screen.getByRole("radio", { name: "Arquivo" }).getAttribute("aria-checked")).toBe("true")
        fireEvent.click(screen.getByRole("radio", { name: "Colar texto" }))
        expect((screen.getByLabelText("JSON das contas a importar") as HTMLTextAreaElement).value).toBe("")
    })

    it("revisão: nada marcado; clicar no card marca, destaca e clicar de novo desmarca", () => {
        render(<ImportAccountsDialog open onOpenChange={vi.fn()} />)
        pasteAndRead(JSON.stringify(entries))
        expect(mocks.previewMutate.mock.calls[0]![0]).toHaveLength(3)
        expect(screen.getByText("Atualiza")).toBeTruthy()
        expect(screen.getByText("Nova")).toBeTruthy()
        expect(screen.getByText("Sem alteração")).toBeTruthy()
        expect(screen.getByTestId("import-summary").textContent).toMatch(/0selecionadas.*1nova.*1atualiza.*1sem alteração/)
        expect(submit().textContent).toMatch(/Importar 0 contas/)
        expect(submit().disabled).toBe(true)
        expect(screen.queryByText("Selecionada")).toBeNull()

        const card = screen.getByRole("button", { name: "Selecionar a conta Pessoal para importar" })
        fireEvent.click(card)
        const selected = screen.getByRole("button", { name: "Tirar a conta Pessoal da importação" })
        expect(selected.getAttribute("aria-pressed")).toBe("true")
        expect(selected.closest("[data-active]")?.getAttribute("data-active")).toBe("true")
        expect(screen.getByText("Selecionada")).toBeTruthy()
        expect(submit().textContent).toMatch(/Importar 1 conta$/)
        expect(screen.getByText(/substitui a conta marcada como Atualiza/)).toBeTruthy()
        fireEvent.click(selected)
        expect(submit().textContent).toMatch(/Importar 0 contas/)
        // Conta sem alteração não é clicável.
        expect(screen.queryByRole("button", { name: /a conta Trabalho/ })).toBeNull()
    })

    it("envia só as marcadas, na ordem do arquivo", () => {
        render(<ImportAccountsDialog open onOpenChange={vi.fn()} />)
        pasteAndRead(JSON.stringify(entries))
        fireEvent.click(screen.getByRole("button", { name: "Selecionar a conta ChatGPT para importar" }))
        fireEvent.click(screen.getByRole("button", { name: "Selecionar a conta Pessoal para importar" }))
        fireEvent.click(screen.getByLabelText("Entendo que as credenciais serão gravadas"))
        expect(submit().disabled).toBe(false)
        fireEvent.click(submit())
        const body = mocks.importMutate.mock.calls[0]![0] as { entries: { id: string }[]; renew: string[] }
        expect(body.entries.map((entry) => entry.id)).toEqual(["cred_a", "cred_b"])
        expect(body.renew).toEqual([])
    })

    it("Selecionar todas marca só as importáveis; Limpar desmarca", () => {
        render(<ImportAccountsDialog open onOpenChange={vi.fn()} />)
        pasteAndRead(JSON.stringify(entries))
        fireEvent.click(screen.getByRole("button", { name: /Selecionar todas \(2\)/ }))
        expect(submit().textContent).toMatch(/Importar 2 contas/)
        fireEvent.click(screen.getByRole("button", { name: "Limpar seleção" }))
        expect(submit().textContent).toMatch(/Importar 0 contas/)
    })

    it("OAuth mostra o vencimento; ligar Renovar imediatamente marca a conta sem alternar e envia o id", () => {
        render(<ImportAccountsDialog open onOpenChange={vi.fn()} />)
        pasteAndRead(JSON.stringify(entries))
        expect(screen.getByText(/Token de acesso \(arquivo\)/)).toBeTruthy()
        expect(screen.getByText(/expira em .* \(em/)).toBeTruthy()
        expect(screen.getByText(/^venceu há 2 horas$/).className).toMatch(/text-destructive/)
        expect(screen.queryByLabelText("Renovar imediatamente a conta Pessoal")).toBeNull()
        const checkbox = screen.getByLabelText("Renovar imediatamente a conta ChatGPT")
        expect(checkbox.getAttribute("type")).toBe("checkbox")
        expect(checkbox.closest('[data-slot="item-trailing"]')).toBeTruthy()
        expect(screen.getByText(/Token de acesso \(arquivo\)/).closest('[data-slot="token-expiry"]')!.contains(checkbox)).toBe(false)
        fireEvent.click(screen.getByLabelText("Renovar imediatamente a conta ChatGPT"))
        expect(screen.getByRole("button", { name: "Tirar a conta ChatGPT da importação" })).toBeTruthy()
        expect(screen.getByText(/1 conta será renovada na importação/)).toBeTruthy()
        // Desligar o switch não desmarca a conta.
        fireEvent.click(screen.getByLabelText("Renovar imediatamente a conta ChatGPT"))
        expect(screen.getByRole("button", { name: "Tirar a conta ChatGPT da importação" })).toBeTruthy()
        fireEvent.click(screen.getByLabelText("Renovar imediatamente a conta ChatGPT"))
        fireEvent.click(screen.getByLabelText("Entendo que as credenciais serão gravadas"))
        fireEvent.click(submit())
        expect(mocks.importMutate.mock.calls[0]![0]).toMatchObject({ renew: ["cred_b"] })
    })

    it("OAuth sem refresh token: o switch aparece desabilitado", () => {
        mocks.previewMutate.mockImplementation((_entries: unknown, callbacks: Callbacks) => callbacks.onSuccess?.(items.map((item) => (item.key === 1 ? { ...item, renewable: false } : item))))
        render(<ImportAccountsDialog open onOpenChange={vi.fn()} />)
        pasteAndRead(JSON.stringify(entries))
        expect((screen.getByLabelText("Renovar imediatamente a conta ChatGPT") as HTMLInputElement).disabled).toBe(true)
    })

    it("renovação que falhou ou ficou adiada: fecha o diálogo com um toast de aviso", () => {
        const onOpenChange = vi.fn()
        const result = { created: 1, updated: 0, unchanged: 0, renewed: 0, renewFailed: [{ id: "cred_b", label: "ChatGPT", message: "Não foi possível renovar agora: o provider recusou o refresh token. A conta foi importada com o token do arquivo." }], renewDeferred: 0, failed: [] }
        mocks.importMutate.mockImplementation((_body: unknown, callbacks: Callbacks) => callbacks.onSuccess?.(result))
        render(<ImportAccountsDialog open onOpenChange={onOpenChange} />)
        pasteAndRead(JSON.stringify(entries))
        fireEvent.click(screen.getByLabelText("Renovar imediatamente a conta ChatGPT"))
        fireEvent.click(screen.getByLabelText("Entendo que as credenciais serão gravadas"))
        fireEvent.click(submit())
        expect(mocks.toastSuccess).not.toHaveBeenCalled()
        expect(mocks.toastWarning).toHaveBeenCalledWith("1 conta gravada; 1 não foi renovada", { description: expect.stringMatching(/recusou o refresh token.*Veja na aba Contas\.$/) })
        expect(onOpenChange).toHaveBeenCalledWith(false)
    })

    it("conta de chave não tem o checkbox; OAuth que não expira também não", () => {
        mocks.previewMutate.mockImplementation((_entries: unknown, callbacks: Callbacks) => callbacks.onSuccess?.(items.map((item) => (item.key === 1 ? { ...item, expiresAt: 0, renewable: false } : item))))
        render(<ImportAccountsDialog open onOpenChange={vi.fn()} />)
        pasteAndRead(JSON.stringify(entries))
        expect(screen.queryByLabelText(/Renovar imediatamente/)).toBeNull()
        expect(screen.getByText("não expira")).toBeTruthy()
    })

    it("fechar durante a pré-visualização descarta a resposta que chega depois", () => {
        let pending: Callbacks = {}
        mocks.previewMutate.mockImplementation((_entries: unknown, callbacks: Callbacks) => {
            pending = callbacks
        })
        const { rerender } = render(<ImportAccountsDialog open onOpenChange={vi.fn()} />)
        pasteAndRead(JSON.stringify(entries))
        fireEvent.click(screen.getByRole("button", { name: "Cancelar" }))
        rerender(<ImportAccountsDialog open={false} onOpenChange={vi.fn()} />)
        act(() => pending.onSuccess?.(items))
        rerender(<ImportAccountsDialog open onOpenChange={vi.fn()} />)
        expect(screen.queryByText("Pessoal")).toBeNull()
        expect(screen.getByRole("radio", { name: "Arquivo" })).toBeTruthy()
        act(() => pending.onError?.(new Error("tarde")))
        expect(screen.queryByRole("alert")).toBeNull()
    })

    it("fechar enquanto o arquivo é lido descarta a leitura", async () => {
        let resolveText!: (value: string) => void
        const file = new File(["x"], "contas.json", { type: "application/json" })
        Object.defineProperty(file, "text", { value: () => new Promise<string>((resolve) => (resolveText = resolve)) })
        const { rerender } = render(<ImportAccountsDialog open onOpenChange={vi.fn()} />)
        fireEvent.change(screen.getByLabelText("Escolher o arquivo JSON das contas"), { target: { files: [file] } })
        fireEvent.click(screen.getByRole("button", { name: "Cancelar" }))
        rerender(<ImportAccountsDialog open={false} onOpenChange={vi.fn()} />)
        await act(async () => resolveText(JSON.stringify(entries)))
        rerender(<ImportAccountsDialog open onOpenChange={vi.fn()} />)
        expect(mocks.previewMutate).not.toHaveBeenCalled()
        expect(screen.queryByText("Pessoal")).toBeNull()
    })

    it("Voltar e ler de novo recomeça tudo desmarcado", () => {
        render(<ImportAccountsDialog open onOpenChange={vi.fn()} />)
        pasteAndRead(JSON.stringify(entries))
        fireEvent.click(screen.getByRole("button", { name: "Selecionar a conta Pessoal para importar" }))
        fireEvent.click(screen.getByRole("button", { name: /Voltar/ }))
        fireEvent.click(screen.getByRole("button", { name: "Ler contas" }))
        expect(submit().textContent).toMatch(/Importar 0 contas/)
    })

    it("sucesso fecha o diálogo e mostra quantas contas foram gravadas", () => {
        const onOpenChange = vi.fn()
        mocks.importMutate.mockImplementation((_body: unknown, callbacks: Callbacks) => callbacks.onSuccess?.({ created: 1, updated: 1, unchanged: 0, renewed: 1, renewFailed: [], renewDeferred: 0, failed: [] }))
        render(<ImportAccountsDialog open onOpenChange={onOpenChange} />)
        pasteAndRead(JSON.stringify(entries))
        fireEvent.click(screen.getByRole("button", { name: /Selecionar todas/ }))
        fireEvent.click(screen.getByLabelText("Entendo que as credenciais serão gravadas"))
        fireEvent.click(screen.getByRole("button", { name: /Importar 2 contas/ }))
        expect(mocks.toastSuccess).toHaveBeenCalledWith("2 contas gravadas no OpenCode", { description: "1 nova · 1 atualizada · 1 renovada" })
        expect(onOpenChange).toHaveBeenCalledWith(false)
    })

    it("falha mantém o diálogo aberto, a seleção e marca a conta que falhou; desmarcar apaga o alerta", () => {
        const onOpenChange = vi.fn()
        const details = { created: 1, updated: 0, unchanged: 0, renewed: 0, renewFailed: [], renewDeferred: 0, failed: [{ id: "cred_a", label: "Pessoal", message: "O OpenCode recusou o pedido" }] }
        mocks.importMutate.mockImplementation((_body: unknown, callbacks: Callbacks) => callbacks.onError?.({ details }))
        render(<ImportAccountsDialog open onOpenChange={onOpenChange} />)
        pasteAndRead(JSON.stringify(entries))
        fireEvent.click(screen.getByRole("button", { name: /Selecionar todas/ }))
        fireEvent.click(screen.getByLabelText("Entendo que as credenciais serão gravadas"))
        fireEvent.click(screen.getByRole("button", { name: /Importar 2 contas/ }))
        expect(onOpenChange).not.toHaveBeenCalledWith(false)
        expect(screen.getByText("O OpenCode recusou o pedido")).toBeTruthy()
        expect(screen.getByRole("button", { name: "Tirar a conta ChatGPT da importação" })).toBeTruthy()
        expect(document.body.textContent).not.toContain(SECRET)

        fireEvent.click(screen.getByRole("button", { name: "Tirar a conta Pessoal da importação" }))
        expect(screen.queryByText("O OpenCode recusou o pedido")).toBeNull()
    })
})
