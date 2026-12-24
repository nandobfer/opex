import { OBSERVABILITY_PATH, observabilityProjectPath } from "./constants"

/** Painel do projeto filtrado pelo épico. Sem um projeto medido no repositório dele, a lista de projetos. */
export const epicObservabilityPath = ({ id, observedProject }: { id: string; observedProject: { id: string } | null }): string =>
    observedProject ? observabilityProjectPath(observedProject.id, { epicos: id }) : OBSERVABILITY_PATH
