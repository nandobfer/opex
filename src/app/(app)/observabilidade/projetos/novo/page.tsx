import { ProjectEditorPage } from "@/features/observability/components/project-editor/ProjectEditorPage"
import { observabilityProjectSchema } from "@/features/observability/schemas"

/** `/observabilidade/projetos/novo`: cadastro de um projeto; `?alvo=` já vem escolhido da lista. Ver aicontext/modules/observability.md. */
export default async function NovoProjetoObservabilidadePage({ searchParams }: { searchParams: Promise<{ alvo?: string | string[] }> }) {
    const target = observabilityProjectSchema.safeParse((await searchParams).alvo)
    return <ProjectEditorPage target={target.success ? target.data : null} />
}
