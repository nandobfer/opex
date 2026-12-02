/** @vitest-environment happy-dom */

import React, { useState } from "react"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { framerMotionMock } from "../helpers/framer-motion"

vi.mock("framer-motion", () => framerMotionMock())

import { StickyHoverPopover } from "@/components/ui/sticky-hover-popover"

/** OPE-245: painel que abre no hover (na hora), no foco por teclado e no toque e só fecha com clique fora ou Esc. */

const onTriggerClick = vi.fn()

function Harness({ disabled = false, touchOpensInsteadOfClick = false, initialOpen = false }: { disabled?: boolean; touchOpensInsteadOfClick?: boolean; initialOpen?: boolean }) {
    const [open, setOpen] = useState(initialOpen)
    return (
        <div>
            <StickyHoverPopover open={open} onOpenChange={setOpen} label="Painel de teste" disabled={disabled} touchOpensInsteadOfClick={touchOpensInsteadOfClick} testId="painel" trigger={<button type="button" onClick={onTriggerClick}>Gatilho</button>}>
                <textarea aria-label="Campo do painel" />
            </StickyHoverPopover>
            <button type="button">fora</button>
            <button type="button" data-keep-popover-open="">citar</button>
        </div>
    )
}

const trigger = () => screen.getByRole("button", { name: "Gatilho" })
const panel = () => screen.queryByTestId("painel")
const mouse = { pointerType: "mouse" }
// O Radix registra o "clique fora" num timeout depois de abrir.
// Com o botão principal, o Radix espera o `click` para fechar.
const clickOn = (element: HTMLElement) => {
    fireEvent.pointerDown(element, { button: 0, pointerType: "mouse" })
    fireEvent.click(element)
}
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 5)))

afterEach(() => {
    cleanup()
    onTriggerClick.mockClear()
})

describe("StickyHoverPopover", () => {
    it("o hover do mouse abre na hora e sair com o cursor não fecha", async () => {
        render(<Harness />)
        expect(panel()).toBeNull()
        fireEvent.pointerEnter(trigger(), mouse)
        expect(panel()).toBeTruthy()
        fireEvent.pointerLeave(trigger(), mouse)
        await settle()
        expect(panel()).toBeTruthy()
        expect(panel()!.getAttribute("aria-label")).toBe("Painel de teste")
        expect(panel()!.hasAttribute("data-ctrl-enter-scope")).toBe(true)
    })

    it("clique fora fecha (sem tocar no gatilho)", async () => {
        render(<Harness />)
        fireEvent.pointerEnter(trigger(), mouse)
        await settle()
        clickOn(screen.getByRole("button", { name: "fora" }))
        expect(panel()).toBeNull()
    })

    it("clique fora fecha; clique no próprio gatilho não fecha", async () => {
        render(<Harness />)
        fireEvent.pointerEnter(trigger(), mouse)
        await settle()
        clickOn(trigger())
        expect(panel()).toBeTruthy()
        expect(onTriggerClick).toHaveBeenCalledTimes(1)
        clickOn(screen.getByRole("button", { name: "fora" }))
        expect(panel()).toBeNull()
    })

    it("clique num controle marcado com data-keep-popover-open (citar no campo) não fecha", async () => {
        render(<Harness />)
        fireEvent.pointerEnter(trigger(), mouse)
        await settle()
        clickOn(screen.getByRole("button", { name: "citar" }))
        expect(panel()).toBeTruthy()
    })

    it("perder o foco não fecha; Esc fecha", async () => {
        render(<Harness />)
        fireEvent.pointerEnter(trigger(), mouse)
        await settle()
        fireEvent.focusIn(screen.getByRole("button", { name: "fora" }))
        expect(panel()).toBeTruthy()
        fireEvent.keyDown(panel()!, { key: "Escape" })
        expect(panel()).toBeNull()
    })

    it("hover não rouba o foco; a abertura pelo consumidor (clique) leva o foco ao campo", async () => {
        const { unmount } = render(<Harness />)
        fireEvent.pointerEnter(trigger(), mouse)
        await settle()
        expect(document.activeElement).not.toBe(screen.getByLabelText("Campo do painel"))
        unmount()
        render(<Harness initialOpen />)
        await settle()
        expect(document.activeElement).toBe(screen.getByLabelText("Campo do painel"))
    })

    it("toque não abre pelo pointerenter; foco por teclado abre", () => {
        render(<Harness />)
        fireEvent.pointerEnter(trigger(), { pointerType: "touch" })
        expect(panel()).toBeNull()
        fireEvent.focus(trigger())
        expect(panel()).toBeTruthy()
    })

    it("foco vindo do clique do mouse não abre (o clique é do botão)", () => {
        render(<Harness />)
        fireEvent.pointerDown(trigger(), mouse)
        fireEvent.focus(trigger())
        expect(panel()).toBeNull()
    })

    it("touchOpensInsteadOfClick: o primeiro toque abre o painel sem acionar o botão", () => {
        render(<Harness touchOpensInsteadOfClick />)
        fireEvent.pointerDown(trigger(), { pointerType: "touch" })
        fireEvent.click(trigger())
        expect(panel()).toBeTruthy()
        expect(onTriggerClick).not.toHaveBeenCalled()
    })

    it("bloqueado: hover, foco e toque não abrem; um painel já aberto continua aberto", () => {
        const { unmount } = render(<Harness disabled />)
        fireEvent.pointerEnter(trigger(), mouse)
        fireEvent.focus(trigger())
        expect(panel()).toBeNull()
        unmount()
        render(<Harness disabled initialOpen />)
        expect(panel()).toBeTruthy()
    })
})
