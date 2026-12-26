/** @vitest-environment happy-dom */

import { cleanup, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ push: vi.fn(), sync: vi.fn(async () => undefined), report: vi.fn(async (_: { workbenchId: string | null; seq: number; observedAt: number }) => undefined) }))
vi.mock("next/navigation", () => ({ useRouter: () => mocks }))
vi.mock("@/features/push/client", () => ({ syncPushDevice: mocks.sync, reportPushViewing: mocks.report }))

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

    it("informa a mesa em foco ao entrar, a cada intervalo e ao perder o foco", async () => {
        vi.useFakeTimers()
        const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true)
        renderHook(() => usePushClientBridge())
        const pane = renderHook(() => useViewedWorkbench("w1"))
        await vi.advanceTimersByTimeAsync(15_000)
        const seen = () => mocks.report.mock.calls.map(([report]) => report.workbenchId)
        expect(seen()).toEqual(["w1", "w1"])
        window.dispatchEvent(new Event("blur"))
        focus.mockReturnValue(false)
        await vi.advanceTimersByTimeAsync(30_000)
        expect(seen()).toEqual(["w1", "w1", null])
        expect(mocks.report.mock.calls.map(([report]) => report.seq)).toEqual([1, 2, 3])
        pane.unmount()
        focus.mockRestore()
        vi.useRealTimers()
    })

    it("data o foco quando ele é observado, mesmo com o envio anterior ainda preso", async () => {
        vi.useFakeTimers()
        vi.spyOn(document, "hasFocus").mockReturnValue(true)
        let release!: () => void
        mocks.report.mockReturnValueOnce(new Promise((resolve) => (release = () => resolve(undefined))))
        renderHook(() => usePushClientBridge())
        renderHook(() => useViewedWorkbench("w1"))
        await vi.advanceTimersByTimeAsync(15_000)
        const observed = performance.now()
        await vi.advanceTimersByTimeAsync(8_000)
        release()
        await vi.advanceTimersByTimeAsync(0)
        expect(mocks.report.mock.calls[1]![0]).toMatchObject({ seq: 2, observedAt: observed })
        vi.restoreAllMocks()
        vi.useRealTimers()
    })

    it("navega por dentro do app ao clicar na notificação e confere a inscrição ao abrir", async () => {
        renderHook(() => usePushClientBridge())
        expect(send({ type: "opex:push-navigate", url: "/desenvolvimento/ope-1" })).toHaveBeenCalledWith(true)
        expect(mocks.push).toHaveBeenCalledWith("/desenvolvimento/ope-1")
        await vi.waitFor(() => expect(mocks.sync).toHaveBeenCalledTimes(1))
    })
})
