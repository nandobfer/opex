/** @vitest-environment happy-dom */
import React from "react"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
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
    toastError: vi.fn(),
}))

vi.mock("framer-motion", () => framerMotionMock())
vi.mock("sonner", () => ({ toast: { success: mocks.toastSuccess, error: mocks.toastError } }))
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
    { key: 0, id: "cred_a", integrationId: "anthropic", providerName: "Anthropic", label: "Pessoal", method: "key", methodLabel: "Chave de API", status: "update", note: null, existingLabel: null, changes: ["chave"] },
    { key: 1, id: "cred_b", integrationId: "openai", providerName: "OpenAI", label: "ChatGPT", method: "oauth", methodLabel: "ChatGPT Plus/Pro", status: "new", note: null, existingLabel: null, changes: [] },
    { key: 2, id: "cred_c", integrationId: "anthropic", providerName: "Anthropic", label: "Trabalho", method: "key", methodLabel: "Chave de API", status: "unchanged", note: "Já está igual no OpenCode", existingLabel: null, changes: [] },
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

    it("revisão: selos, resumo, remover/desfazer ajustam o botão e o corpo enviado", () => {
        render(<ImportAccountsDialog open onOpenChange={vi.fn()} />)
        pasteAndRead(JSON.stringify(entries))
        expect(mocks.previewMutate.mock.calls[0]![0]).toHaveLength(3)
        expect(screen.getByText("Atualiza")).toBeTruthy()
        expect(screen.getByText("Nova")).toBeTruthy()
        expect(screen.getByText("Sem alteração")).toBeTruthy()
        expect(screen.getByTestId("import-summary").textContent).toMatch(/1nova.*1atualiza.*1sem alteração/)
        const submit = () => screen.getByRole("button", { name: /Importar \d+ conta/ }) as HTMLButtonElement
        expect(submit().textContent).toMatch(/Importar 2 contas/)
        expect(submit().disabled).toBe(true)
        expect(screen.getByText(/substitui a conta marcada como Atualiza/)).toBeTruthy()

        fireEvent.click(screen.getByRole("button", { name: "Remover Pessoal da importação" }))
        expect(submit().textContent).toMatch(/Importar 1 conta/)
        fireEvent.click(screen.getByRole("button", { name: "Desfazer a remoção de Pessoal" }))
        expect(submit().textContent).toMatch(/Importar 2 contas/)
        fireEvent.click(screen.getByRole("button", { name: "Remover ChatGPT da importação" }))

        fireEvent.click(screen.getByLabelText("Entendo que as credenciais serão gravadas"))
        expect(submit().disabled).toBe(false)
        fireEvent.click(submit())
        expect(mocks.importMutate.mock.calls[0]![0].map((entry: { id: string }) => entry.id)).toEqual(["cred_a", "cred_c"])
    })

    it("sucesso fecha o diálogo e mostra quantas contas foram gravadas", () => {
        const onOpenChange = vi.fn()
        mocks.importMutate.mockImplementation((_entries: unknown, callbacks: Callbacks) => callbacks.onSuccess?.({ created: 1, updated: 1, unchanged: 1, failed: [] }))
        render(<ImportAccountsDialog open onOpenChange={onOpenChange} />)
        pasteAndRead(JSON.stringify(entries))
        fireEvent.click(screen.getByLabelText("Entendo que as credenciais serão gravadas"))
        fireEvent.click(screen.getByRole("button", { name: /Importar 2 contas/ }))
        expect(mocks.toastSuccess).toHaveBeenCalledWith("2 contas gravadas no OpenCode", { description: "1 nova · 1 atualizada" })
        expect(onOpenChange).toHaveBeenCalledWith(false)
    })

    it("falha mantém o diálogo aberto, a seleção e marca a conta que falhou", () => {
        const onOpenChange = vi.fn()
        const details = { created: 1, updated: 0, unchanged: 0, failed: [{ id: "cred_a", label: "Pessoal", message: "O OpenCode recusou o pedido" }] }
        mocks.importMutate.mockImplementation((_entries: unknown, callbacks: Callbacks) => callbacks.onError?.({ details }))
        render(<ImportAccountsDialog open onOpenChange={onOpenChange} />)
        pasteAndRead(JSON.stringify(entries))
        fireEvent.click(screen.getByRole("button", { name: "Remover Trabalho da importação" }))
        fireEvent.click(screen.getByLabelText("Entendo que as credenciais serão gravadas"))
        fireEvent.click(screen.getByRole("button", { name: /Importar 2 contas/ }))
        expect(onOpenChange).not.toHaveBeenCalledWith(false)
        expect(screen.getByText("O OpenCode recusou o pedido")).toBeTruthy()
        expect(screen.getByRole("button", { name: "Desfazer a remoção de Trabalho" })).toBeTruthy()
        expect(document.body.textContent).not.toContain(SECRET)

        // Tirar da importação a conta que falhou apaga o alerta dela.
        fireEvent.click(screen.getByRole("button", { name: "Remover Pessoal da importação" }))
        expect(screen.queryByText("O OpenCode recusou o pedido")).toBeNull()
    })
})
