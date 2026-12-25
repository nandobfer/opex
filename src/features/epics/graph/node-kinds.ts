import type { EpicNodeKind } from "./types"

/** Registro dos tipos de nó (módulo puro). Tipo novo entra aqui e no mapa de componentes do canvas. */

export const EPIC_PANEL_TABS = ["visao-geral", "saude", "dependencias", "desenvolvimento", "historico", "metricas"] as const
export type EpicPanelTab = (typeof EPIC_PANEL_TABS)[number]

export const EPIC_PANEL_TAB_LABELS: Record<EpicPanelTab, string> = {
    "visao-geral": "Visão geral",
    saude: "Saúde",
    dependencias: "Dependências",
    desenvolvimento: "Desenvolvimento",
    historico: "Histórico",
    metricas: "Métricas",
}

export interface NodeKindDefinition {
    label: string
    /** Tamanho fixo do cartão, o mesmo em todos os níveis de zoom (o layout depende dele). */
    width: number
    height: number
    /** Pode abrir mesa. */
    executable: boolean
    /** Entra no progresso do épico. */
    countsInProgress: boolean
    /** Pode ser pré-requisito de uma entrega na edição visual. */
    canBlock: boolean
    tabs: readonly EpicPanelTab[]
}

export const NODE_KINDS: Record<EpicNodeKind, NodeKindDefinition> = {
    epic: { label: "Épico", width: 304, height: 176, executable: false, countsInProgress: false, canBlock: false, tabs: ["visao-geral", "saude", "metricas", "dependencias", "historico"] },
    delivery: { label: "Entrega", width: 272, height: 184, executable: true, countsInProgress: true, canBlock: true, tabs: ["visao-geral", "saude", "dependencias", "desenvolvimento", "historico"] },
    external: { label: "Externa", width: 220, height: 88, executable: false, countsInProgress: false, canBlock: true, tabs: ["visao-geral", "dependencias"] },
}

/** Tamanho do nó que substitui as entregas recolhidas. */
export const COLLAPSED_NODE_SIZE = { width: 220, height: 72 } as const

export const tabFor = (kind: EpicNodeKind, tab: EpicPanelTab): EpicPanelTab => (NODE_KINDS[kind].tabs.includes(tab) ? tab : NODE_KINDS[kind].tabs[0]!)
