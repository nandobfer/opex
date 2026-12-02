/** @vitest-environment happy-dom */

import { act, renderHook } from "@testing-library/react"
import { beforeEach, describe, expect, it } from "vitest"
import { appendQuoteToWorkbenchDraft, clearWorkbenchDraft, readWorkbenchDraft, useWorkbenchDraft, workbenchDraftKey } from "@/features/agentic/hooks/useWorkbenchDraft"

/** OPE-245 (D3): rascunho dos campos da barra da mesa no navegador, por mesa e por campo. */

beforeEach(() => window.localStorage.clear())

describe("useWorkbenchDraft", () => {
    it("o texto sobrevive a desmontar e montar (fechar o popover ou recarregar)", () => {
        const first = renderHook(() => useWorkbenchDraft("w1", "implement"))
        act(() => first.result.current.setValue("Use o componente X"))
        first.unmount()
        const again = renderHook(() => useWorkbenchDraft("w1", "implement"))
        expect(again.result.current.value).toBe("Use o componente X")
    })

    it("clear apaga o rascunho (envio com sucesso)", () => {
        const { result } = renderHook(() => useWorkbenchDraft("w1", "revise-plan"))
        act(() => result.current.setValue("Mude o passo 2"))
        act(() => result.current.clear())
        expect(result.current.value).toBe("")
        expect(window.localStorage.getItem(workbenchDraftKey("w1", "revise-plan"))).toBeNull()
    })

    it("as chaves são separadas por mesa e por campo", () => {
        const implement = renderHook(() => useWorkbenchDraft("w1", "implement"))
        act(() => implement.result.current.setValue("A"))
        expect(readWorkbenchDraft("w2", "implement")).toBe("")
        expect(readWorkbenchDraft("w1", "revise-plan")).toBe("")
        expect(readWorkbenchDraft("w1", "implement")).toBe("A")
    })

    it("a citação entra no fim do rascunho e o hook montado acompanha", () => {
        const { result } = renderHook(() => useWorkbenchDraft("w1", "implement"))
        act(() => result.current.setValue("Antes"))
        act(() => appendQuoteToWorkbenchDraft("w1", "implement", "Passo 1"))
        expect(result.current.value).toContain("> Passo 1")
        expect(result.current.value.startsWith("Antes")).toBe(true)
        act(() => clearWorkbenchDraft("w1", "implement"))
        expect(result.current.value).toBe("")
    })
})
