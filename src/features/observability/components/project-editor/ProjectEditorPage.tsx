"use client"

import Link from "next/link"
import { FileSearch } from "lucide-react"
import { EmptyState } from "@/components/feedback/EmptyState"
import { ErrorState } from "@/components/feedback/ErrorState"
import { FormPageSkeleton } from "@/components/form-page/FormPageSkeleton"
import { Button } from "@/components/ui/button"
import { apiErrorCode, apiErrorMessage } from "@/lib/api"
import { OBSERVABILITY_PATH } from "../../constants"
import { useObservabilityRealtime } from "../../hooks/useObservability"
import { useObservabilitySources, useProjectRegistration } from "../../hooks/useObservabilityProjects"
import { PROJECT_SECTIONS } from "../../project-editor"
import { ProjectEditorForm } from "./ProjectEditorForm"

export const ProjectEditorSkeleton = () => <FormPageSkeleton sections={PROJECT_SECTIONS.length} cards={PROJECT_SECTIONS.length} label="Carregando o projeto" />

/** `/observabilidade/projetos/novo` e `/observabilidade/[projeto]/editar` (OPE-283). */
export function ProjectEditorPage({ id = null, target = null }: { id?: string | null; target?: string | null }) {
    useObservabilityRealtime(id ?? undefined)
    const registration = useProjectRegistration(id)
    const sources = useObservabilitySources()
    if (id && registration.isError && !registration.data) {
        if (apiErrorCode(registration.error) === "UNKNOWN_PROJECT")
            return (
                <EmptyState icon={FileSearch} title="Projeto não encontrado" description="Ele não está cadastrado na observabilidade.">
                    <Button asChild size="sm" variant="outline">
                        <Link href={OBSERVABILITY_PATH}>Voltar para a Observabilidade</Link>
                    </Button>
                </EmptyState>
            )
        return <ErrorState title="Não foi possível carregar o projeto" description={apiErrorMessage(registration.error, "Tente novamente.")} onRetry={() => void registration.refetch()} />
    }
    // No Novo com alvo escolhido, as sugestões precisam das listas. Se elas falharem, o formulário abre sem elas.
    if (id ? !registration.data : sources.isPending) return <ProjectEditorSkeleton />
    return <ProjectEditorForm key={id ?? "novo"} detail={registration.data ?? null} sources={sources} target={target} />
}
