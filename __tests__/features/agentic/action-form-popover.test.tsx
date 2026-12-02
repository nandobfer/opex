/** @vitest-environment happy-dom */

import React, { useState } from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { framerMotionMock } from "../../helpers/framer-motion"

vi.mock("framer-motion", () => framerMotionMock())

import { CtrlEnterSubmit } from "@/components/ctrl-enter-submit"
import { ActionFormPopover, ACTION_FORM_POPOVER_TEST_ID } from "@/features/agentic/components/workbench/ActionFormPopover"
import { NO_ATTACHMENTS } from "@/features/agentic/components/workbench/FeedbackComposer"

/** OPE-245: o popover de formulário único dos botões da barra da mesa (Implementar e feedbacks). */

const onSubmit = vi.fn()

function Harness({ minLength, blockReason = null, initial = "" }: { minLength: number; blockReason?: string | null; initial?: string }) {
    const [open, setOpen] = useState(true)
    const [value, setValue] = useState(initial)
    return (
        <>
            <CtrlEnterSubmit />
            <ActionFormPopover
                open={open}
                onOpenChange={setOpen}
                trigger={<button type="button">Gatilho</button>}
                id="campo"
                copy={{ title: "O que precisa mudar?", placeholder: "Ex.: …", submit: "Enviar" }}
                hint="Vai para o planejador."
                minLength={minLength}
                value={value}
                onValueChange={setValue}
                attachments={NO_ATTACHMENTS}
                pending={false}
                blockReason={blockReason}
                onSubmit={onSubmit}
            />
        </>
    )
}

const submit = () => screen.getByRole("button", { name: /Enviar/ })

afterEach(() => {
    cleanup()
    onSubmit.mockClear()
})

describe("ActionFormPopover", () => {
    it("feedback (mínimo 3): envio desabilitado abaixo do mínimo e habilitado depois", () => {
        render(<Harness minLength={3} />)
        expect(screen.getByTestId(ACTION_FORM_POPOVER_TEST_ID)).toBeTruthy()
        expect(screen.getByText("Vai para o planejador.")).toBeTruthy()
        expect(submit().hasAttribute("disabled")).toBe(true)
        fireEvent.change(screen.getByLabelText("O que precisa mudar?", { selector: "textarea" }), { target: { value: "  ok  " } })
        expect(submit().hasAttribute("disabled")).toBe(true)
        fireEvent.change(screen.getByLabelText("O que precisa mudar?", { selector: "textarea" }), { target: { value: "  Use X  " } })
        fireEvent.click(submit())
        expect(onSubmit).toHaveBeenCalledWith("Use X")
    })

    it("mínimo 0 (Implementar): pode enviar vazio", () => {
        render(<Harness minLength={0} />)
        fireEvent.click(submit())
        expect(onSubmit).toHaveBeenCalledWith("")
    })

    it("bloqueio desabilita o envio e mostra o motivo no title", () => {
        render(<Harness minLength={0} blockReason="Responda as decisões do Sentinela" />)
        expect(submit().hasAttribute("disabled")).toBe(true)
        expect(submit().getAttribute("title")).toBe("Responda as decisões do Sentinela")
    })

    it("Ctrl+Enter no campo aciona o envio do próprio popover (o painel é o escopo)", () => {
        render(<Harness minLength={3} initial="Mude o passo 2" />)
        fireEvent.keyDown(screen.getByLabelText("O que precisa mudar?", { selector: "textarea" }), { key: "Enter", ctrlKey: true })
        expect(onSubmit).toHaveBeenCalledWith("Mude o passo 2")
    })

    it("Cancelar fecha o popover", () => {
        render(<Harness minLength={3} />)
        fireEvent.click(screen.getByRole("button", { name: /Cancelar/ }))
        expect(screen.queryByTestId(ACTION_FORM_POPOVER_TEST_ID)).toBeNull()
    })
})
