import { ProjectEditorPage } from "@/features/observability/components/project-editor/ProjectEditorPage"

/** `/observabilidade/[projeto]/editar`: cadastro do projeto. Ver aicontext/modules/observability.md. */
export default async function EditarProjetoObservabilidadePage({ params }: { params: Promise<{ projeto: string }> }) {
    const { projeto } = await params
    return <ProjectEditorPage key={projeto} id={projeto} />
}
