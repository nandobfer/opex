"use client"

import { useCallback, useMemo } from "react"
import { replaceInPage, urlFilterCodecs, useUrlFilters, type UrlFilterSchema } from "@/hooks/useUrlFilters"
import { isDraftNode } from "../graph/draft"
import { EPIC_PANEL_TABS, type EpicPanelTab } from "../graph/node-kinds"
import type { GraphNodeDto } from "../graph/types"

interface GraphUrl {
    tarefa: string
    aba: EpicPanelTab
}

const DEFAULTS: GraphUrl = { tarefa: "", aba: "visao-geral" }
const SCHEMA: UrlFilterSchema<GraphUrl> = { tarefa: urlFilterCodecs.string(), aba: urlFilterCodecs.string(EPIC_PANEL_TABS) }

/** Como o nó aparece em `?tarefa=`: o código em minúsculas; a tarefa ainda não salva usa a chave do rascunho. */
export const nodeUrlRef = (node: Pick<GraphNodeDto, "key" | "label">) => (isDraftNode(node.key) ? node.key : node.label.toLowerCase())

/**
 * Troca na URL a tarefa provisória pela que nasceu ao salvar, mantendo a aba. Lê o endereço na hora: a gravação pode terminar
 * depois de a pessoa mudar de aba ou de página.
 */
export function replaceSelectedRef(refs: ReadonlyMap<string, string>): void {
    const params = new URLSearchParams(window.location.search)
    const next = refs.get(params.get("tarefa")?.toLowerCase() ?? "")
    if (!next) return
    params.set("tarefa", next)
    replaceInPage(`?${params}`)
}

/** Nó selecionado e aba do painel, na URL (`?tarefa=ope-273&aba=dependencias`). */
export function useGraphSelection(nodes: readonly GraphNodeDto[]) {
    const [url, setUrl] = useUrlFilters(DEFAULTS, SCHEMA)
    const ref = url.tarefa.toLowerCase()
    const selected = useMemo(() => (ref ? (nodes.find((node) => nodeUrlRef(node) === ref || node.key === ref) ?? null) : null), [nodes, ref])
    const select = useCallback(
        (node: Pick<GraphNodeDto, "key" | "label"> | null, tab?: EpicPanelTab) => setUrl((current) => (node ? { tarefa: nodeUrlRef(node), aba: tab ?? current.aba } : DEFAULTS)),
        [setUrl],
    )
    const setTab = useCallback((aba: EpicPanelTab) => setUrl((current) => ({ ...current, aba })), [setUrl])
    return { selected, tab: url.aba, select, setTab }
}
