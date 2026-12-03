"use client"

import { useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { AnimatePresence, motion } from "framer-motion"
import { AlertTriangle, Monitor, Plus, SearchX, Server } from "lucide-react"
import { Button } from "@/components/ui/button"
import { CadastroHeader } from "@/components/list/CadastroHeader"
import { EmptyState } from "@/components/feedback/EmptyState"
import { ErrorState } from "@/components/feedback/ErrorState"
import { apiErrorMessage } from "@/lib/api"
import { useUrlFilters } from "@/hooks/useUrlFilters"
import { DEFAULT_ENVIRONMENT_FILTERS, ENVIRONMENT_FILTER_SCHEMA, filterEnvironmentList, hasActiveEnvironmentFilters } from "../filters"
import { deployPath, ENVIRONMENT_NEW_PATH, ENVIRONMENT_SERVERS_PATH, environmentServerPath } from "../constants"
import { useEnvironments, useEnvironmentsRealtime } from "../hooks/useEnvironments"
import { Badge } from "@/components/ui/badge"
import type { EnvironmentDto, EnvironmentListServerDto, EnvironmentsListDto, UnmanagedProjectDto } from "../types"
import { groupByPlacement, serverNameOf, type PlacementGroup } from "../view"
import { portLinkHost } from "../container-ports"
import { AdoptDialog } from "./AdoptDialog"
import { ComposeDialog } from "./ComposeDialog"
import { BuilderCard } from "./builder/BuilderCard"
import { DeleteEnvironmentDialog } from "./DeleteEnvironmentDialog"
import { DeployHistoryDialog } from "./DeployHistoryDialog"
import { EnvironmentCard, type CardIntent } from "./EnvironmentCard"
import { EnvironmentCardSkeleton } from "./card/EnvironmentCardSkeleton"
import { EnvironmentsFiltersBar } from "./EnvironmentsFiltersBar"
import { ENV_CARD_LIST_CLASS } from "./card/environment-card-layout"
import { usePortLinkHost } from "./card/usePortLinkHost"
import { MoveDialog } from "./MoveDialog"
import { UnmanagedList } from "./UnmanagedList"

/** Servidores da lista; uma resposta antiga (sem `servers`) vira só o Servidor do Opex. */
function listServers(data: EnvironmentsListDto): EnvironmentListServerDto[] {
    if (data.servers?.length) return data.servers
    const id = data.serverId ?? "opex"
    const available = data.serverAvailable !== false
    return [{ id, name: "Servidor do Opex", isDefault: true, available, reason: data.serverReason ?? null, readiness: available ? "ready" : "incomplete", address: null, host: data.hosts?.server ?? null, linkHost: data.portLinkHost, lastTestOk: null }]
}

type Dialog = { kind: "delete" | "move" | "history" | "compose"; env: EnvironmentDto } | { kind: "adopt"; project: UnmanagedProjectDto } | null

function EnvironmentsContent() {
    useEnvironmentsRealtime()
    const query = useEnvironments()
    const router = useRouter()
    const [dialog, setDialog] = useState<Dialog>(null)
    // Deploy (ou mudança de máquina) iniciado: abre a página do log, como a gaveta abria antes (OPE-208).
    const openDeploy = (id: string) => router.push(deployPath(id))
    const data = query.data
    const [filters, setFilters, resetFilters] = useUrlFilters(DEFAULT_ENVIRONMENT_FILTERS, ENVIRONMENT_FILTER_SCHEMA)
    const servers = useMemo(() => (data ? listServers(data) : []), [data])
    const opexId = servers.find((server) => server.isDefault)?.id ?? null
    const filtered = useMemo(() => filterEnvironmentList({ items: data?.items ?? [], unmanaged: data?.unmanaged ?? [] }, filters, opexId), [data, filters, opexId])
    const groups = groupByPlacement(filtered.items, servers)
    const filtering = hasActiveEnvironmentFilters(filters)
    const nothingFound = Boolean(data && filtering && (data.items.length || data.unmanaged.length) && !filtered.items.length && !filtered.unmanaged.length)
    const linkHost = usePortLinkHost(data?.portLinkHost)
    const pageHost = usePortLinkHost(null)
    const serverOf = (id: string | null | undefined) => servers.find((server) => server.id === (id ?? opexId)) ?? null
    /** Props do card pelo servidor onde o ambiente está (OPE-242): motivo, links, capacidade e o nome. */
    const cardServer = (env: EnvironmentDto, group: PlacementGroup) => {
        const located = serverOf(env.deployedOn ? env.deployedOn.serverId : env.serverId)
        const remote = located && !located.isDefault ? located : null
        return {
            serverReason: located && !located.available ? (located.reason ?? `${located.name} não está pronto`) : !located && data?.serverAvailable === false ? (data.serverReason ?? "O Servidor do Opex não está pronto") : null,
            linkHost: remote ? portLinkHost(remote.linkHost, pageHost) : linkHost,
            capacity: group.kind === "pc" ? (data?.hosts?.pc ?? null) : (located?.host ?? data?.hosts?.server ?? null),
            remoteServerName: remote?.name ?? null,
            // A origem que o próximo deploy retira (a pendente de um mover que falhou, ou onde está implantado).
            deployedServerName: env.originServerId ? serverNameOf(servers, env.originServerId) : env.deployedOn ? serverNameOf(servers, env.deployedOn.serverId ?? opexId) : null,
        }
    }
    const onIntent = (env: EnvironmentDto, intent: CardIntent) => {
        if (intent.kind === "deploy-started") openDeploy(intent.deployId)
        else setDialog({ kind: intent.kind, env })
    }

    return (
        <div className="flex flex-col gap-6">
            <CadastroHeader title="Ambientes" description="Projetos Docker Compose no servidor e no PC (Builder Machine), com deploy, logs e mover entre máquinas." actionLabel="Novo ambiente" actionIcon={<Plus className="h-4 w-4" />} onAction={() => router.push(ENVIRONMENT_NEW_PATH)}>
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    {data && !data.serverAvailable ? (
                        <span className="flex items-center gap-1.5 text-warning" role="alert">
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden />
                            {data.serverReason ?? "O Servidor do Opex não está pronto"}
                            {data.serverId ? (
                                <Link href={environmentServerPath(data.serverId)} className="font-medium underline underline-offset-2 hover:text-foreground">
                                    Abrir o Servidor do Opex
                                </Link>
                            ) : null}
                        </span>
                    ) : (
                        <span>{data ? (data.pcAvailable ? "PC disponível (túnel aberto)" : (data.pcReason ?? "PC indisponível")) : "Conferindo as máquinas…"}</span>
                    )}
                    <Button asChild variant="ghost" size="sm" className="ml-auto gap-1.5">
                        <Link href={ENVIRONMENT_SERVERS_PATH}>
                            <Server className="h-4 w-4" aria-hidden /> Servidores
                        </Link>
                    </Button>
                </div>
            </CadastroHeader>
            <BuilderCard />
            <EnvironmentsFiltersBar filters={filters} setFilters={setFilters} onClear={resetFilters} total={filtered.items.length + filtered.unmanaged.length} servers={servers} />
            {query.isLoading ? (
                <EnvironmentCardSkeleton />
            ) : query.isError || !data ? (
                <ErrorState title="Não foi possível carregar os ambientes" description={apiErrorMessage(query.error, "Tente novamente.")} onRetry={() => void query.refetch()} />
            ) : (
                <>
                    {nothingFound && <EmptyState icon={SearchX} title="Nenhum ambiente com estes filtros" description="Ajuste a busca, a máquina, a situação ou a origem." actionLabel="Limpar filtros" onAction={resetFilters} />}
                    {!data.items.length && !filtering && <EmptyState icon={Server} title="Nenhum ambiente ainda" description="Crie um a partir do repositório de uma central ou com um compose gerenciado (escrito aqui), ou adote um projeto do compose em execução." actionLabel="Novo ambiente" onAction={() => router.push(ENVIRONMENT_NEW_PATH)} />}
                    {groups.map((group) => {
                        const Icon = group.kind === "pc" ? Monitor : Server
                        const server = group.kind === "server" ? serverOf(group.serverId) : null
                        return (
                            <section key={group.key} aria-label={group.name} className="space-y-3">
                                <h2 className="flex flex-wrap items-center gap-2 text-sm font-semibold text-foreground">
                                    <Icon className="h-4 w-4" aria-hidden /> {group.name}
                                    {group.isDefault && group.kind === "server" ? <Badge variant="secondary">Padrão</Badge> : null}
                                    <span className="font-normal text-muted-foreground">{group.items.length}</span>
                                    {server && !server.available ? (
                                        <span className="flex items-center gap-1 text-xs font-normal text-warning" role="alert">
                                            <AlertTriangle className="h-3.5 w-3.5" aria-hidden /> {server.reason ?? "Indisponível"}
                                        </span>
                                    ) : null}
                                </h2>
                                <ul className={ENV_CARD_LIST_CLASS}>
                                    <AnimatePresence initial={false}>
                                        {group.items.map((env) => (
                                            <motion.li key={env.id} layout="position" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.2 }}>
                                                <EnvironmentCard env={env} pcAvailable={data.pcAvailable} {...cardServer(env, group)} onIntent={(intent) => onIntent(env, intent)} />
                                            </motion.li>
                                        ))}
                                    </AnimatePresence>
                                </ul>
                            </section>
                        )
                    })}
                    <UnmanagedList projects={filtered.unmanaged} servers={servers} onAdopt={(project) => setDialog({ kind: "adopt", project })} />
                </>
            )}
            <DeleteEnvironmentDialog env={dialog?.kind === "delete" ? dialog.env : null} onClose={() => setDialog(null)} />
            <MoveDialog env={dialog?.kind === "move" ? dialog.env : null} pcAvailable={data?.pcAvailable ?? false} pcReason={data?.pcReason ?? null} onClose={() => setDialog(null)} onStarted={openDeploy} />
            <DeployHistoryDialog env={dialog?.kind === "history" ? dialog.env : null} onClose={() => setDialog(null)} />
            <ComposeDialog env={dialog?.kind === "compose" ? (data?.items.find((item) => item.id === dialog.env.id) ?? dialog.env) : null} onClose={() => setDialog(null)} />
            <AdoptDialog project={dialog?.kind === "adopt" ? dialog.project : null} serverName={dialog?.kind === "adopt" ? serverNameOf(servers, dialog.project.serverId) : null} onClose={() => setDialog(null)} />
        </div>
    )
}

/** Página `/ambientes`. */
export function EnvironmentsPage() {
    return <EnvironmentsContent />
}
