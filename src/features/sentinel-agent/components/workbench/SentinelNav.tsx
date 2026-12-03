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

/**
 * "Ver no Sentinela" (OPE-249): abre a aba Sentinela na avaliação pedida (triagem ou conferência). `nonce` muda a
 * cada clique, para o mesmo alvo voltar a valer depois de o dono trocar a rodada na aba.
 */
export interface SentinelTarget {
    kind: "triage" | "review"
    id: string
    nonce: number
}

export interface SentinelNavValue {
    openPlan: (target: Omit<PlanTarget, "nonce">) => void
    planTarget: PlanTarget | null
    openSentinel?: (target: Omit<SentinelTarget, "nonce">) => void
    sentinelTarget?: SentinelTarget | null
    /** A mesa aberta (os cards da Saída da IA decidem se são interativos pela etapa). */
    workbench: WorkbenchDto
    /**
     * Desvios com escolha feita na tela e ainda não salva (F7 da revisão adversária): enquanto houver algum,
     * "Aprovar e seguir" e "Enviar decisões ao planejador" ficam bloqueados — senão o servidor gravaria "Manter"
     * contra o que a tela mostra.
     */
    unsavedDeviations?: ReadonlySet<string>
    setUnsavedDeviation?: (hunkId: string, unsaved: boolean) => void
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
