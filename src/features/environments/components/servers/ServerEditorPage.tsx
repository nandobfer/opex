"use client"

import Link from "next/link"
import { FileSearch } from "lucide-react"
import { FormPageSkeleton } from "@/components/form-page/FormPageSkeleton"
import { EmptyState } from "@/components/feedback/EmptyState"
import { ErrorState } from "@/components/feedback/ErrorState"
import { Button } from "@/components/ui/button"
import { apiErrorMessage } from "@/lib/api"
import { ENVIRONMENT_SERVERS_PATH } from "../../constants"
import { useEnvironmentServers, useEnvironmentServersRealtime } from "../../hooks/useEnvironmentServers"
import { SERVER_FORM_SECTIONS } from "../../server-editor-sections"
import { ServerEditorForm } from "./ServerEditorForm"

/** Carregamento da página do servidor: o mesmo leiaute do formulário (cabeçalho, índice e cards das seções). */
export function ServerEditorSkeleton({ saved = false }: { saved?: boolean }) {
    // Servidor salvo: mais o card do builder dele (OPE-242).
    const count = SERVER_FORM_SECTIONS.length + (saved ? 1 : 0)
    return <FormPageSkeleton sections={count} cards={count} label="Carregando o servidor" />
}

/** Páginas `/ambientes/servidores/novo` e `/ambientes/servidores/[id]` (OPE-241): o servidor vem da lista (mesma consulta e tempo real). */
export function ServerEditorPage({ id }: { id?: string }) {
    useEnvironmentServersRealtime()
    const query = useEnvironmentServers()
    if (query.isLoading) return <ServerEditorSkeleton saved={Boolean(id)} />
    if (query.isError || !query.data) return <ErrorState title="Não foi possível carregar o servidor" description={apiErrorMessage(query.error, "Tente novamente.")} onRetry={() => void query.refetch()} />
    const server = id ? (query.data.find((item) => item.id === id) ?? null) : null
    if (id && !server) {
        return (
            <EmptyState icon={FileSearch} title="Servidor não encontrado" description="Ele pode ter sido removido ou o endereço está incorreto.">
                <Button asChild size="sm" variant="outline">
                    <Link href={ENVIRONMENT_SERVERS_PATH}>Voltar para Servidores</Link>
                </Button>
            </EmptyState>
        )
    }
    return <ServerEditorForm key={server?.id ?? "novo"} server={server} />
}
