"use client"

import { useCallback } from "react"
import { z } from "zod"
import { readPersistentState, usePersistentState, writePersistentState } from "@/hooks/usePersistentState"
import { insertQuote } from "@/lib/markdown/quote"
import type { FeedbackAction } from "../workbench-action-items"

/**
 * Rascunho de um campo da barra da mesa, guardado no navegador (OPE-245, D3, 02/12/2026): fechar o popover
 * (ou recarregar a página) não perde o texto, como o rascunho do chat do Agente Opex. Um rascunho por mesa e
 * por campo; some no envio com sucesso (`clearWorkbenchDraft`).
 */

export type WorkbenchDraftField = "implement" | FeedbackAction

// Sem teto: um texto longo demais no schema voltaria ao padrão (vazio) e o rascunho sumiria.
const draftSchema = z.string()

export const workbenchDraftKey = (workbenchId: string, field: WorkbenchDraftField) => `workbench-draft:v1:${workbenchId}:${field}`

export function readWorkbenchDraft(workbenchId: string, field: WorkbenchDraftField): string {
    return readPersistentState(workbenchDraftKey(workbenchId, field), draftSchema, "")
}

/** Insere a citação no fim do rascunho (campo fechado: sem cursor). */
export function appendQuoteToWorkbenchDraft(workbenchId: string, field: WorkbenchDraftField, quote: string) {
    const current = readWorkbenchDraft(workbenchId, field)
    writePersistentState(workbenchDraftKey(workbenchId, field), insertQuote(current, current.length, quote).value)
}

/** Esquece o rascunho (envio com sucesso). */
export function clearWorkbenchDraft(workbenchId: string, field: WorkbenchDraftField) {
    const key = workbenchDraftKey(workbenchId, field)
    writePersistentState(key, "")
    try {
        window.localStorage.removeItem(key)
    } catch {
        // Armazenamento bloqueado: o valor vazio já foi gravado em memória.
    }
}

export function useWorkbenchDraft(workbenchId: string, field: WorkbenchDraftField) {
    const { value, setValue } = usePersistentState(workbenchDraftKey(workbenchId, field), draftSchema, "")
    const clear = useCallback(() => clearWorkbenchDraft(workbenchId, field), [workbenchId, field])
    return { value, setValue, clear }
}
