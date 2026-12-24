import { TELEMETRY_PROJECTS } from "@/features/telemetry/constants"
import { OBSERVABILITY_PATH, observabilityProjectPath } from "./constants"

/** Painel do projeto filtrado pelo épico. Sem um projeto medido no repositório dele, a lista de projetos. */
export function epicObservabilityPath({ id, issue }: { id: string; issue: { repo: string } | null }): string {
    const project = TELEMETRY_PROJECTS.find(({ repository }) => repository === issue?.repo)
    return project ? observabilityProjectPath(project.id, { epicos: id }) : OBSERVABILITY_PATH
}
