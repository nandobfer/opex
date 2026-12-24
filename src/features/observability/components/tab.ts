import type { ObservabilityEnvironment } from "../constants"
import type { ReadFilters, ViewState } from "../filters"
import type { ObservabilityOptionsDto } from "../types"

/** O que toda aba da página do projeto recebe. */
export interface ProjectTabProps {
    project: string
    /** Projeto arquivado: os vínculos ficam só para leitura. */
    archived: boolean
    environment: ObservabilityEnvironment
    filters: ReadFilters
    filtering: boolean
    view: ViewState
    onView: (patch: Partial<ViewState>) => void
    options: ObservabilityOptionsDto | undefined
    onOpen: (operation: string) => void
    /** Troca o período da página pelo intervalo escolhido num gráfico (ISO). */
    onRange: (from: string, to: string) => void
}
