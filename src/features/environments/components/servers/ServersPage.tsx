"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { AnimatePresence, motion } from "framer-motion"
import { AlertTriangle, ArrowLeft, Plus, Server } from "lucide-react"
import { FormNotice } from "@/components/form-page/FormNotice"
import { CadastroHeader } from "@/components/list/CadastroHeader"
import { CadastroTableCard } from "@/components/list/CadastroTableCard"
import { EmptyState } from "@/components/feedback/EmptyState"
import { ErrorState } from "@/components/feedback/ErrorState"
import { Button } from "@/components/ui/button"
import { apiErrorMessage } from "@/lib/api"
import { ENVIRONMENT_SERVER_NEW_PATH, ENVIRONMENTS_PATH, environmentServerPath } from "../../constants"
import { useDeleteEnvironmentServer, useEnvironmentServers, useEnvironmentServersRealtime } from "../../hooks/useEnvironmentServers"
import { serversNeedingAttention } from "../../server-view"
import type { EnvironmentServerDto } from "../../types"
import { DeleteServerDialog } from "./DeleteServerDialog"
import { ServerRow, ServerRowsSkeleton } from "./ServerRow"

/** Página Servidores (`/ambientes/servidores`, OPE-241): os servidores dos ambientes, com criar, editar e remover. */
export function ServersPage() {
    useEnvironmentServersRealtime()
    const router = useRouter()
    const query = useEnvironmentServers()
    const remove = useDeleteEnvironmentServer()
    const [deleting, setDeleting] = useState<EnvironmentServerDto | null>(null)
    const servers = query.data ?? []
    const attention = serversNeedingAttention(servers)

    return (
        <div className="flex flex-col gap-6">
            <div className="space-y-3">
                <Button asChild variant="ghost" size="sm" className="-ml-2 gap-1.5">
                    <Link href={ENVIRONMENTS_PATH}>
                        <ArrowLeft className="h-4 w-4" aria-hidden /> Ambientes
                    </Link>
                </Button>
                <CadastroHeader title="Servidores" description="Onde os ambientes rodam, acessados por SSH direto. O Servidor do Opex vem criado e não pode ser removido." actionLabel="Novo servidor" actionIcon={<Plus className="h-4 w-4" />} onAction={() => router.push(ENVIRONMENT_SERVER_NEW_PATH)} />
            </div>
            <AnimatePresence initial={false}>
                {attention.map((server) => (
                    <FormNotice
                        key={`${server.id}-${server.readiness}`}
                        tone={server.readiness === "host-key-mismatch" ? "destructive" : "warning"}
                        icon={AlertTriangle}
                        actions={
                            <Button asChild variant="outline" size="sm">
                                <Link href={environmentServerPath(server.id)}>Abrir {server.name}</Link>
                            </Button>
                        }
                    >
                        <strong className="font-medium">{server.name}:</strong> {server.reason}
                    </FormNotice>
                ))}
            </AnimatePresence>
            {query.isLoading ? (
                <CadastroTableCard>
                    <ServerRowsSkeleton />
                </CadastroTableCard>
            ) : query.isError ? (
                <ErrorState title="Não foi possível carregar os servidores" description={apiErrorMessage(query.error, "Tente novamente.")} onRetry={() => void query.refetch()} />
            ) : !servers.length ? (
                <EmptyState icon={Server} title="Nenhum servidor" description="Cadastre o acesso SSH de um servidor para rodar ambientes nele." actionLabel="Novo servidor" onAction={() => router.push(ENVIRONMENT_SERVER_NEW_PATH)} />
            ) : (
                <CadastroTableCard>
                    <ul className="divide-y">
                        <AnimatePresence initial={false}>
                            {servers.map((server) => (
                                <motion.li key={server.id} layout="position" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.2 }}>
                                    <ServerRow server={server} onDelete={() => setDeleting(server)} />
                                </motion.li>
                            ))}
                        </AnimatePresence>
                    </ul>
                </CadastroTableCard>
            )}
            <DeleteServerDialog server={deleting} onClose={() => setDeleting(null)} onConfirm={(server) => remove.mutate(server.id)} />
        </div>
    )
}
