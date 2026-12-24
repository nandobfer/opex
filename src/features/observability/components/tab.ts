import type { ObservabilityEnvironment } from "../constants"
import type { ReadFilters, ViewState } from "../filters"
import type { ObservabilityOptionsDto } from "../types"

/** O que toda aba da página do projeto recebe. */
export interface ProjectTabProps {
    project: string
    environment: ObservabilityEnvironment
    filters: ReadFilters
    filtering: boolean
    view: ViewState
    onView: (patch: Partial<ViewState>) => void
    options: ObservabilityOptionsDto | undefined
    onOpen: (operation: string) => void
}
