/** @vitest-environment happy-dom */
import React from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { framerMotionMock } from "../../helpers/framer-motion"
import type { OpencodeAuthProviderDto } from "@/features/opencode-accounts/types"

const NOW = Date.UTC(2026, 10, 28, 18, 0, 0)
const mocks = vi.hoisted(() => ({ accounts: vi.fn(), refetch: vi.fn(), activate: vi.fn(), remove: vi.fn(), toggle: vi.fn(), reorder: vi.fn(), now: vi.fn() }))
vi.mock("framer-motion", () => framerMotionMock())
vi.mock("@/features/opencode-accounts/hooks/useOpencodeAccounts", () => {
    const idle = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }
    return {
        useOpencodeAccounts: mocks.accounts,
        useOpencodeAccountsRealtime: vi.fn(),
        useActivateOpencodeAccount: () => ({ ...idle, mutate: mocks.activate }),
        useToggleOpencodeAccount: () => ({ ...idle, mutate: mocks.toggle }),
        useReorderOpencodeAccounts: () => ({ ...idle, mutate: mocks.reorder }),
        useRemoveOpencodeAccount: () => ({ ...idle, mutate: mocks.remove }),
        useRenameOpencodeAccount: () => idle,
        useConnectOpencodeKey: () => idle,
        useStartOpencodeOauth: () => idle,
        useStartOpencodeCommand: () => idle,
        useCompleteOpencodeOauth: () => idle,
        useOpencodeLoginStatus: () => ({ data: undefined, isError: false }),
        cancelOpencodeLogin: vi.fn(),
    }
})

vi.mock("@/features/opencode-accounts/hooks/useOpencodeAccountsTransfer", () => {
    const idle = { mutate: vi.fn(), reset: vi.fn(), isPending: false, isIdle: true, isError: false, data: undefined }
    return { useExportOpencodeAccounts: () => idle, usePreviewOpencodeImport: () => idle, useImportOpencodeAccounts: () => idle, importFailureResult: () => null }
})

vi.mock("@/features/opencode-accounts/hooks/useCooldownExpiry", () => ({ useCooldownExpiry: () => mocks.now() }))

import { OpencodeAccountsCard } from "@/features/opencode-accounts/components/OpencodeAccountsCard"
import { APP_SCROLL_CONTAINER_ID } from "@/hooks/usePageVirtualizer"

const anthropic: OpencodeAuthProviderDto = {
    id: "anthropic",
    name: "Anthropic",
    providers: ["Anthropic"],
    methods: [{ kind: "key", id: "key", label: "Chave de API", fields: [] }],
    envNames: [],
    accounts: [
        { id: "cred_a", label: "Pessoal", method: "key", active: true, needsAuth: null, inRotation: true, cooldown: null },
        { id: "cred_b", label: "Trabalho", method: "oauth", active: false, needsAuth: null, inRotation: false, cooldown: null },
    ],
    envConnections: [],
    activeAccountId: "cred_a",
    connected: true,
    rotation: { available: false, reason: "A rotação de contas precisa do plugin opencode-multiaccount ativo no OpenCode (versão 0.3.0 ou mais nova). Sem ele, vale só a conta ativa." },
}
/** Com o opencode-multiaccount: três contas, duas em uso (a ativa e uma em cooldown). */
const rotating: OpencodeAuthProviderDto = {
    ...anthropic,
    rotation: { available: true, reason: null },
    accounts: [
        { id: "cred_c", label: "Reserva", method: "oauth", active: false, needsAuth: null, inRotation: true, cooldown: { until: NOW + 30 * 60_000, source: "reset-header" } },
        { id: "cred_a", label: "Pessoal", method: "key", active: true, needsAuth: null, inRotation: true, cooldown: null },
        { id: "cred_b", label: "Trabalho", method: "oauth", active: false, needsAuth: null, inRotation: false, cooldown: null },
    ],
}
const zeta: OpencodeAuthProviderDto = { ...anthropic, id: "zeta", name: "Zeta AI", providers: [], accounts: [], activeAccountId: null, connected: false }

const ready = (data: OpencodeAuthProviderDto[]) => ({ data, isLoading: false, isError: false, isFetching: false, refetch: mocks.refetch })
const inPage = (ui: React.ReactNode) => render(<main id={APP_SCROLL_CONTAINER_ID}>{ui}</main>)

beforeEach(() => {
    vi.clearAllMocks()
    mocks.accounts.mockReturnValue(ready([anthropic, zeta]))
    mocks.now.mockReturnValue(NOW)
})
afterEach(cleanup)

describe("aba Contas do OpenCode", () => {
    it("Exportar e Importar ficam na barra da aba e esperam a configuração salva", () => {
        const { unmount } = inPage(<OpencodeAccountsCard dirty={false} />)
        const exportButton = screen.getByRole("button", { name: /Exportar/ }) as HTMLButtonElement
        expect(exportButton.disabled).toBe(false)
        expect((screen.getByRole("button", { name: /Importar/ }) as HTMLButtonElement).disabled).toBe(false)
        fireEvent.click(exportButton)
        expect(screen.getByText("Exportar contas do OpenCode")).toBeTruthy()
        unmount()
        inPage(<OpencodeAccountsCard dirty />)
        expect((screen.getByRole("button", { name: /Exportar/ }) as HTMLButtonElement).disabled).toBe(true)
        expect((screen.getByRole("button", { name: /Importar/ }) as HTMLButtonElement).disabled).toBe(true)
    })

    it("mostra só os conectados com a conta em uso; buscar mostra todos", () => {
        inPage(<OpencodeAccountsCard dirty={false} />)
        expect(screen.getByText("Anthropic")).toBeTruthy()
        expect(screen.getByText("Pessoal")).toBeTruthy()
        expect(screen.queryByText("Zeta AI")).toBeNull()
        fireEvent.change(screen.getByLabelText("Buscar provider"), { target: { value: "zeta" } })
        expect(screen.getByText("Zeta AI")).toBeTruthy()
        expect(screen.getByText("Não conectado")).toBeTruthy()
    })

    it("expande o provider para selecionar outra conta", () => {
        inPage(<OpencodeAccountsCard dirty={false} />)
        fireEvent.click(screen.getByRole("button", { name: /Anthropic/ }))
        expect(screen.getByText("Em uso")).toBeTruthy()
        expect(screen.queryByRole("button", { name: "Usar a conta Pessoal" })).toBeNull()
        fireEvent.click(screen.getByRole("button", { name: "Usar a conta Trabalho" }))
        expect(mocks.activate).toHaveBeenCalledWith({ integrationId: "anthropic", accountId: "cred_b" })
        // Sem o plugin: aviso, sem handle de arrastar e sem seleção múltipla.
        expect(screen.getByText(/precisa do plugin opencode-multiaccount/)).toBeTruthy()
        expect(screen.queryByRole("button", { name: /Arrastar a conta/ })).toBeNull()
        expect(mocks.toggle).not.toHaveBeenCalled()
    })

    it("com a rotação: várias em uso, ativa destacada, cooldown com horário e handle de arrastar", () => {
        mocks.accounts.mockReturnValue(ready([rotating]))
        inPage(<OpencodeAccountsCard dirty={false} />)
        expect(screen.getByText("+1 em uso")).toBeTruthy()
        fireEvent.click(screen.getByRole("button", { name: /Anthropic/ }))
        expect(screen.getAllByText("Em uso")).toHaveLength(2)
        expect(screen.getAllByText("Ativa")).toHaveLength(1)
        expect(screen.getByText(/Em cooldown até \d{2}:\d{2}/)).toBeTruthy()
        expect(screen.getAllByRole("button", { name: /Arrastar a conta/ }).map((button) => button.getAttribute("aria-label"))).toEqual([
            "Arrastar a conta Reserva",
            "Arrastar a conta Pessoal",
            "Arrastar a conta Trabalho",
        ])
        fireEvent.click(screen.getByRole("button", { name: "Pôr a conta Trabalho em uso" }))
        expect(mocks.toggle).toHaveBeenCalledWith({ integrationId: "anthropic", accountId: "cred_b", selected: true })
        fireEvent.click(screen.getByRole("button", { name: "Tirar a conta Reserva de uso" }))
        expect(mocks.toggle).toHaveBeenCalledWith({ integrationId: "anthropic", accountId: "cred_c", selected: false })
        // A ativa não sai da rotação pelo card.
        expect(screen.queryByRole("button", { name: "Tirar a conta Pessoal de uso" })).toBeNull()
        fireEvent.click(screen.getByRole("button", { name: "Usar a conta Trabalho agora" }))
        expect(mocks.activate).toHaveBeenCalledWith({ integrationId: "anthropic", accountId: "cred_b" })
    })

    it("o selo de cooldown some quando o horário passa", () => {
        mocks.accounts.mockReturnValue(ready([rotating]))
        mocks.now.mockReturnValue(NOW + 31 * 60_000)
        inPage(<OpencodeAccountsCard dirty={false} />)
        fireEvent.click(screen.getByRole("button", { name: /Anthropic/ }))
        expect(screen.queryByText(/Em cooldown até/)).toBeNull()
    })

    it("remover pede confirmação e avisa quando é a conta em uso", () => {
        inPage(<OpencodeAccountsCard dirty={false} />)
        fireEvent.click(screen.getByRole("button", { name: /Anthropic/ }))
        fireEvent.click(screen.getByRole("button", { name: "Remover Pessoal" }))
        expect(mocks.remove).not.toHaveBeenCalled()
        expect(screen.getByText(/Esta é a conta em uso/)).toBeTruthy()
        fireEvent.click(screen.getByRole("button", { name: "Remover" }))
        expect(mocks.remove).toHaveBeenCalledWith({ accountId: "cred_a" }, expect.anything())
    })

    it("acima de 50 providers desenha só os visíveis", () => {
        const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(800)
        const many = Array.from({ length: 200 }, (_, index) => ({ ...anthropic, id: `p${index}`, name: `Provider ${String(index).padStart(3, "0")}` }))
        mocks.accounts.mockReturnValue(ready(many))
        inPage(<OpencodeAccountsCard dirty={false} />)
        const rendered = screen.getAllByText(/^Provider \d{3}$/)
        expect(rendered.length).toBeGreaterThan(0)
        expect(rendered.length).toBeLessThan(200)
        expect(rendered[0]!.textContent).toBe("Provider 000")
        height.mockRestore()
    })

    it("sem conectados, oferece mostrar todos", () => {
        mocks.accounts.mockReturnValue(ready([zeta]))
        inPage(<OpencodeAccountsCard dirty={false} />)
        expect(screen.getByText("Nenhum provider conectado")).toBeTruthy()
        fireEvent.click(screen.getByRole("button", { name: "Mostrar todos" }))
        expect(screen.getByText("Zeta AI")).toBeTruthy()
    })

    it("erro com tentar novamente e aviso com alterações não salvas", () => {
        mocks.accounts.mockReturnValue({ data: undefined, isLoading: false, isError: true, error: new Error("x"), isFetching: false, refetch: mocks.refetch })
        inPage(<OpencodeAccountsCard dirty={false} />)
        expect(screen.getByText("Não foi possível listar os providers")).toBeTruthy()
        fireEvent.click(screen.getByRole("button", { name: /Tentar novamente/ }))
        expect(mocks.refetch).toHaveBeenCalled()
        cleanup()
        inPage(<OpencodeAccountsCard dirty />)
        expect(screen.getByText(/Salve as alterações/)).toBeTruthy()
        expect(mocks.accounts).toHaveBeenLastCalledWith(false)
    })
})
