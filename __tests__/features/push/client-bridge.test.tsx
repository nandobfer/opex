/** @vitest-environment happy-dom */

import { cleanup, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ push: vi.fn(), sync: vi.fn(async () => undefined) }))
vi.mock("next/navigation", () => ({ useRouter: () => mocks }))
vi.mock("@/features/push/client", () => ({ syncPushDevice: mocks.sync }))

import { useViewedWorkbench } from "@/features/agentic/hooks/useViewedWorkbench"
import { usePushClientBridge } from "@/features/push/hooks/usePushClientBridge"

let container: EventTarget
const send = (data: unknown) => {
    const port = { postMessage: vi.fn() }
    const event = new Event("message") as Event & { data?: unknown; ports?: unknown[] }
    event.data = data
    event.ports = [port]
    container.dispatchEvent(event)
    return port.postMessage
}

beforeEach(() => {
    vi.clearAllMocks()
    container = new EventTarget()
    Object.defineProperty(navigator, "serviceWorker", { value: container, configurable: true })
})
afterEach(cleanup)

describe("usePushClientBridge", () => {
    it("responde só pela mesa que está na tela e esquece ao sair dela", () => {
        renderHook(() => usePushClientBridge())
        const pane = renderHook(({ id }: { id: string | null }) => useViewedWorkbench(id), { initialProps: { id: "w1" as string | null } })
        expect(send({ type: "opex:push-viewing", workbenchId: "w1" })).toHaveBeenCalledWith(true)
        expect(send({ type: "opex:push-viewing", workbenchId: "w2" })).toHaveBeenCalledWith(false)
        pane.rerender({ id: "w2" })
        expect(send({ type: "opex:push-viewing", workbenchId: "w2" })).toHaveBeenCalledWith(true)
        pane.unmount()
        expect(send({ type: "opex:push-viewing", workbenchId: "w2" })).toHaveBeenCalledWith(false)
    })

    it("navega por dentro do app ao clicar na notificação e confere a inscrição ao abrir", async () => {
        renderHook(() => usePushClientBridge())
        expect(send({ type: "opex:push-navigate", url: "/desenvolvimento/ope-1" })).toHaveBeenCalledWith(true)
        expect(mocks.push).toHaveBeenCalledWith("/desenvolvimento/ope-1")
        await vi.waitFor(() => expect(mocks.sync).toHaveBeenCalledTimes(1))
    })
})
