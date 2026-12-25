import type { EpicStatus } from "@/lib/db/models/Epic"

/** Estado de desenvolvimento do épico (OPE-279): calculado na leitura e independente do acompanhamento. */

export const DEVELOPMENT_STATES = ["planned", "developing", "delivered", "evolving", "archived"] as const
export type DevelopmentState = (typeof DEVELOPMENT_STATES)[number]
export const DEVELOPMENT_STATE_LABELS: Record<DevelopmentState, string> = { planned: "Planejado", developing: "Em desenvolvimento", delivered: "Entregue", evolving: "Em evolução", archived: "Arquivado" }

export interface DevelopmentFacts {
    status: EpicStatus
    /** Ciclo de desenvolvimento atual: passa de 1 ao retomar o épico. */
    cycle: number
    children: readonly { delivered: boolean; started: boolean; /** Nasceu de uma proposta do Agente Prognóstico. */ fromAnalysis: boolean }[]
}

export function developmentState({ status, cycle, children }: DevelopmentFacts): DevelopmentState {
    if (status === "archived") return "archived"
    if (status === "concluded" || (children.length > 0 && children.every(({ delivered }) => delivered))) return "delivered"
    if (cycle > 1 || children.some(({ fromAnalysis }) => fromAnalysis)) return "evolving"
    return children.some(({ delivered, started }) => delivered || started) ? "developing" : "planned"
}
