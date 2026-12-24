import { notFound } from "next/navigation"
import { ProjectPage } from "@/features/observability/components/ProjectPage"
import { TELEMETRY_PROJECTS } from "@/features/telemetry/constants"

/** `/observabilidade/[projeto]`: uso, erros e tempo de um projeto. Ver aicontext/modules/observability.md. */
export default async function ObservabilidadeProjetoPage({ params }: { params: Promise<{ projeto: string }> }) {
    const { projeto } = await params
    const project = TELEMETRY_PROJECTS.find(({ id }) => id === projeto)
    if (!project) notFound()
    return <ProjectPage key={project.id} project={project.id} name={project.name} />
}
