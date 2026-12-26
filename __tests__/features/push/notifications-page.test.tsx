/** @vitest-environment happy-dom */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ read: vi.fn(), enable: vi.fn(), disable: vi.fn(), test: vi.fn(), success: vi.fn(), error: vi.fn() }))
vi.mock("framer-motion", async () => (await import("../../helpers/framer-motion")).framerMotionMock())
vi.mock("sonner", () => ({ toast: { success: mocks.success, error: mocks.error } }))
vi.mock("@/features/push/client", () => ({ readPushDevice: mocks.read, enablePushDevice: mocks.enable, disablePushDevice: mocks.disable, testPushDevice: mocks.test }))

import NotificacoesPage from "@/app/(app)/configuracoes/notificacoes/page"

const show = () =>
    render(
        <QueryClientProvider client={new QueryClient()}>
            <NotificacoesPage />
        </QueryClientProvider>,
    )
const toggle = () => screen.findByRole("checkbox", { name: "Notificações neste dispositivo" }) as Promise<HTMLInputElement>
const testButton = () => screen.getByRole("button", { name: "Enviar notificação de teste" }) as HTMLButtonElement

beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset()
})
afterEach(cleanup)

describe("Configurações › Notificações", () => {
    it("abrir a tela não pede permissão; o clique ativa e libera o teste", async () => {
        mocks.read.mockResolvedValue("inactive")
        mocks.enable.mockResolvedValue("active")
        mocks.test.mockResolvedValue(undefined)
        show()
        const input = await toggle()
        expect(mocks.enable).not.toHaveBeenCalled()
        expect(testButton().disabled).toBe(true)
        fireEvent.click(input)
        await screen.findByText("Ativada")
        fireEvent.click(testButton())
        await waitFor(() => expect(mocks.success).toHaveBeenCalledWith("Notificação de teste enviada."))
    })

    it("falha ao ativar volta a chave e mostra o motivo", async () => {
        mocks.read.mockResolvedValue("inactive")
        mocks.enable.mockRejectedValue(new Error("O service worker não respondeu."))
        show()
        fireEvent.click(await toggle())
        await waitFor(() => expect(mocks.error).toHaveBeenCalledWith("O service worker não respondeu."))
        await waitFor(async () => expect((await toggle()).checked).toBe(false))
    })

    it("desativa o dispositivo", async () => {
        mocks.read.mockResolvedValue("active")
        mocks.disable.mockResolvedValue("inactive")
        show()
        const input = await toggle()
        expect(input.checked).toBe(true)
        fireEvent.click(input)
        await screen.findByText("Desativada")
    })

    it.each([
        ["blocked", "Bloqueada no navegador", /Libere nas permissões/],
        ["insecure", "Sem suporte", /HTTPS/],
        ["ios-install", "Sem suporte", /Tela de Início/],
    ])("%s explica o que fazer e trava a chave", async (state, label, hint) => {
        mocks.read.mockResolvedValue(state)
        show()
        expect((await toggle()).disabled).toBe(true)
        expect(screen.getByText(label)).toBeTruthy()
        expect(screen.getByText(hint)).toBeTruthy()
    })
})
