"use client"

import { useState } from "react"

/**
 * Sessão de edição das páginas de formulário (editor de ambiente, servidor dos ambientes): percebe uma versão
 * MAIS NOVA que a carregada (alterada em outra aba ou pelo Agente Opex; a lista pode chegar atrasada logo depois
 * do próprio salvar) e guarda o momento do último "Salvo".
 */
export function useEditorSession(updatedAt: string | null) {
    const [loadedAt, setLoadedAt] = useState(updatedAt)
    const [savedAt, setSavedAt] = useState<number | null>(null)
    const changedElsewhere = Boolean(updatedAt && loadedAt && updatedAt > loadedAt)
    return {
        changedElsewhere,
        /** A versão mostrada no formulário passou a ser esta (recarregar, manter o que está editando, salvar). */
        markLoaded: (at: string | null) => setLoadedAt(at),
        savedAt,
        markSaved: () => setSavedAt(Date.now()),
        dismissSaved: () => setSavedAt(null),
    }
}
