import { notFound } from "next/navigation"
import { ProjectPage } from "@/features/observability/components/ProjectPage"
import { findObservedProject } from "@/features/observability/server/registry"
import { dbConnect } from "@/lib/db"

/** `/observabilidade/[projeto]`: uso, erros e tempo de um projeto. Ver aicontext/modules/observability.md. */
export default async function ObservabilidadeProjetoPage({ params }: { params: Promise<{ projeto: string }> }) {
    const { projeto } = await params
    await dbConnect()
    const project = await findObservedProject(projeto)
    if (!project) notFound()
    return <ProjectPage key={project.id} project={project.id} name={project.name} archivedAt={project.archivedAt ? new Date(project.archivedAt).toISOString() : null} />
}
