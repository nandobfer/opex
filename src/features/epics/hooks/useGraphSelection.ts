"use client"

import { useCallback, useMemo } from "react"
import { replaceInPage, urlFilterCodecs, useUrlFilters, type UrlFilterSchema } from "@/hooks/useUrlFilters"
import { isDraftNode } from "../graph/draft"
import { diagnosticOf, type DiagnosticNode } from "../graph/evolution"
import { EPIC_PANEL_TABS, type EpicPanelTab } from "../graph/node-kinds"
import type { GraphEvolutionDto, GraphNodeDto } from "../graph/types"
import { taskKey } from "../keys"

interface GraphUrl {
    tarefa: string
    /** Análise ou proposta (`analysis:<id>`, `proposal:<id>`). */
    no: string
    aba: EpicPanelTab
}

const DEFAULTS: GraphUrl = { tarefa: "", no: "", aba: "visao-geral" }
const SCHEMA: UrlFilterSchema<GraphUrl> = { tarefa: urlFilterCodecs.string(), no: urlFilterCodecs.string(), aba: urlFilterCodecs.string(EPIC_PANEL_TABS) }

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

/** Nó selecionado e aba do painel, na URL (`?tarefa=ope-273&aba=dependencias` ou `?no=analysis:<id>`). */
export function useGraphSelection(nodes: readonly GraphNodeDto[], evolution: GraphEvolutionDto) {
    const [url, setUrl] = useUrlFilters(DEFAULTS, SCHEMA)
    const ref = url.tarefa.toLowerCase()
    const selected = useMemo(() => {
        if (ref) return nodes.find((node) => nodeUrlRef(node) === ref || node.key === ref) ?? null
        // A proposta aprovada virou tarefa: a seleção continua no mesmo lugar do grafo.
        const origin = url.no ? evolution.origins.find(({ proposalId }) => `proposal:${proposalId}` === url.no) : undefined
        return (origin && nodes.find((node) => node.key === taskKey(origin.taskId))) ?? null
    }, [nodes, ref, url.no, evolution.origins])
    const diagnostic = useMemo<DiagnosticNode | null>(() => (selected || !url.no ? null : diagnosticOf(evolution, url.no)), [selected, url.no, evolution])
    const select = useCallback(
        (node: Pick<GraphNodeDto, "key" | "label"> | null, tab?: EpicPanelTab) => setUrl((current) => (node ? { tarefa: nodeUrlRef(node), no: "", aba: tab ?? current.aba } : DEFAULTS)),
        [setUrl],
    )
    const selectDiagnostic = useCallback((key: string) => setUrl((current) => ({ ...current, tarefa: "", no: key })), [setUrl])
    const setTab = useCallback((aba: EpicPanelTab) => setUrl((current) => ({ ...current, aba })), [setUrl])
    return { selected, diagnostic, tab: url.aba, select, selectDiagnostic, setTab }
}
