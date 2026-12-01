"use client"

import { createContext, useContext, type ReactNode } from "react"
import type { WorkbenchDto } from "@/features/agentic/types"

/**
 * Navegação da mesa a partir dos cards do Agente Sentinela (OPE-232): "Ver no plano" abre a aba do plano na
 * versão do item e rola até o trecho (pelos offsets `data-md-start`/`data-md-end` do Markdown).
 */

export interface PlanTarget {
    version: number
    start: number
    end: number
    /** Muda a cada clique (o mesmo trecho pode ser pedido de novo). */
    nonce: number
}

export interface SentinelNavValue {
    openPlan: (target: Omit<PlanTarget, "nonce">) => void
    planTarget: PlanTarget | null
    /** A mesa aberta (os cards da Saída da IA decidem se são interativos pela etapa). */
    workbench: WorkbenchDto
}

const SentinelNavContext = createContext<SentinelNavValue | null>(null)

export function SentinelNavProvider({ value, children }: { value: SentinelNavValue; children: ReactNode }) {
    return <SentinelNavContext.Provider value={value}>{children}</SentinelNavContext.Provider>
}

export const useSentinelNav = () => useContext(SentinelNavContext)

/** Elemento do Markdown do plano que contém o trecho (o mais interno), para rolar e destacar. */
export function findPlanElement(root: ParentNode, start: number, end: number): HTMLElement | null {
    const nodes = Array.from(root.querySelectorAll<HTMLElement>("[data-md-start]"))
    let best: HTMLElement | null = null
    let bestSize = Number.POSITIVE_INFINITY
    for (const node of nodes) {
        const from = Number(node.getAttribute("data-md-start"))
        const to = Number(node.getAttribute("data-md-end"))
        if (!Number.isFinite(from) || !Number.isFinite(to)) continue
        // Contém o início do trecho (ou se sobrepõe a ele) — o menor elemento vence.
        const overlaps = from <= start ? to > start : from < end
        if (!overlaps) continue
        const size = to - from
        if (size < bestSize) {
            best = node
            bestSize = size
        }
    }
    return best
}
