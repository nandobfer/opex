"use client"

import { createContext, useContext, useMemo, type ReactNode } from "react"
import { useEpicList, useEpicsRealtime } from "../hooks/useEpics"
import type { EpicSummaryDto, TaskBlockDto } from "../types"

/**
 * Épicos e bloqueios compartilhados pelas telas de Tarefas. Fora do provider não há épicos: cards, tabela e formulário
 * seguem funcionando sem depender da consulta.
 */
export interface EpicsContextValue {
    epics: readonly EpicSummaryDto[]
    /** Id da tarefa principal → épico. */
    byId: ReadonlyMap<string, EpicSummaryDto>
    /** Chave da coluna → épico. */
    byColumn: ReadonlyMap<string, EpicSummaryDto>
    /** Tarefa → bloqueios que impedem o início. */
    blocks: Readonly<Record<string, TaskBlockDto[]>>
    /** Tarefas que podem começar agora. */
    available: ReadonlySet<string>
}

const EMPTY: EpicsContextValue = { epics: [], byId: new Map(), byColumn: new Map(), blocks: {}, available: new Set() }

export const EpicsContext = createContext<EpicsContextValue>(EMPTY)

export const useEpics = () => useContext(EpicsContext)

export function EpicsProvider({ children }: { children: ReactNode }) {
    useEpicsRealtime()
    const { epics, byId, byColumn, blocks, available } = useEpicList()
    const value = useMemo(() => ({ epics, byId, byColumn, blocks, available }), [epics, byId, byColumn, blocks, available])
    return <EpicsContext.Provider value={value}>{children}</EpicsContext.Provider>
}
