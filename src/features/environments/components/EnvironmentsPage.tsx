"use client"

import { useCallback, useMemo, useState } from "react"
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
import { ENVIRONMENT_NEW_PATH, ENVIRONMENT_SERVERS_PATH, environmentServerPath } from "../constants"
import { listSkewMs } from "../started-deploy"
import { useDeployQueryParam } from "../hooks/useDeployQueryParam"
import { useEnvironments, useEnvironmentsRealtime } from "../hooks/useEnvironments"
import type { Machine } from "../schemas"
import type { EnvironmentDto, UnmanagedProjectDto } from "../types"
import { environmentLogsReason, groupByMachine } from "../view"
import { AdoptDialog } from "./AdoptDialog"
import { ComposeDialog } from "./ComposeDialog"
import { BuilderCard } from "./builder/BuilderCard"
import { DeleteEnvironmentDialog } from "./DeleteEnvironmentDialog"
import { DeployDialog } from "./DeployDialog"
import { DeployHistoryDialog } from "./DeployHistoryDialog"
import { EnvironmentLogsLauncher } from "./EnvironmentLogsLauncher"
import { EnvironmentCard, type CardIntent } from "./EnvironmentCard"
import { EnvironmentCardSkeleton } from "./card/EnvironmentCardSkeleton"
import { EnvironmentsFiltersBar } from "./EnvironmentsFiltersBar"
import { ENV_CARD_LIST_CLASS } from "./card/environment-card-layout"
import { usePortLinkHost } from "./card/usePortLinkHost"
import { MoveDialog } from "./MoveDialog"
import { UnmanagedList } from "./UnmanagedList"

const GROUPS: { machine: Machine; title: string; icon: typeof Server }[] = [
    { machine: "server", title: "Servidor", icon: Server },
    { machine: "pc", title: "PC", icon: Monitor },
]

type Dialog = { kind: "delete" | "move" | "history" | "compose"; env: EnvironmentDto } | { kind: "adopt"; project: UnmanagedProjectDto } | null

function EnvironmentsContent() {
    useEnvironmentsRealtime()
    const query = useEnvironments()
    const router = useRouter()
    const [dialog, setDialog] = useState<Dialog>(null)
    // Modal do deploy (OPE-247): todo gatilho (deploy iniciado, Mover, Último deploy, Ver log, Histórico, `?deploy=`)
    // passa por aqui; os outros diálogos fecham para o modal não ficar por baixo de nenhum.
    const [deployId, setDeployId] = useState<string | null>(null)
    // Logs pedidos pelo modal: presos à abertura do modal que pediu (`opening`). Fechar ou abrir o modal (até o mesmo
    // deploy de novo) descarta o pedido pendente: uma resposta antiga nunca fecha um modal aberto depois.
    const [logsFor, setLogsFor] = useState<{ id: string; name: string; opening: number } | null>(null)
    const [opening, setOpening] = useState(0)
    const openDeploy = useCallback((id: string) => {
        setDialog(null)
        setLogsFor(null)
        setOpening((value) => value + 1)
        setDeployId(id)
    }, [])
    const closeDeploy = () => {
        setLogsFor(null)
        setOpening((value) => value + 1)
        setDeployId(null)
    }
    useDeployQueryParam(openDeploy)
    const data = query.data
    // Relógio pela resposta real do servidor (`checkedAt` × chegada), preservado nas escritas otimistas.
    const clock = useMemo(() => (data ? { serverNow: data.checkedAt, skewMs: listSkewMs(data) } : null), [data])
    // "Logs do ambiente" do modal: a mesma regra do botão Logs do card; o modal só fecha quando os logs chegam.
    const serverReason = data && !data.serverAvailable ? (data.serverReason ?? "O Servidor do Opex não está pronto") : null
    const canOpenEnvironmentLogs = (environmentId: string) => {
        const env = data?.items.find((item) => item.id === environmentId)
        return Boolean(env && environmentLogsReason(env, data?.pcAvailable ?? false, serverReason) === null)
    }
    const openEnvironmentLogs = (environmentId: string) => {
        const env = data?.items.find((item) => item.id === environmentId)
        if (env && deployId && canOpenEnvironmentLogs(environmentId)) setLogsFor({ id: env.id, name: env.name, opening })
    }
    const onEnvironmentLogsLoaded = () => {
        if (!logsFor || logsFor.opening !== opening || deployId === null) return false
        setDeployId(null)
        return true
    }
    const [filters, setFilters, resetFilters] = useUrlFilters(DEFAULT_ENVIRONMENT_FILTERS, ENVIRONMENT_FILTER_SCHEMA)
    const filtered = useMemo(() => filterEnvironmentList({ items: data?.items ?? [], unmanaged: data?.unmanaged ?? [] }, filters), [data, filters])
    const groups = groupByMachine(filtered.items)
    const filtering = hasActiveEnvironmentFilters(filters)
    const nothingFound = Boolean(data && filtering && (data.items.length || data.unmanaged.length) && !filtered.items.length && !filtered.unmanaged.length)
    const linkHost = usePortLinkHost(data?.portLinkHost)
    const onIntent = (env: EnvironmentDto, intent: CardIntent) => {
        if (intent.kind === "deploy-started" || intent.kind === "open-deploy") openDeploy(intent.deployId)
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
            <EnvironmentsFiltersBar filters={filters} setFilters={setFilters} onClear={resetFilters} total={filtered.items.length + filtered.unmanaged.length} />
            {query.isLoading ? (
                <EnvironmentCardSkeleton />
            ) : query.isError || !data ? (
                <ErrorState title="Não foi possível carregar os ambientes" description={apiErrorMessage(query.error, "Tente novamente.")} onRetry={() => void query.refetch()} />
            ) : (
                <>
                    {nothingFound && <EmptyState icon={SearchX} title="Nenhum ambiente com estes filtros" description="Ajuste a busca, a máquina, a situação ou a origem." actionLabel="Limpar filtros" onAction={resetFilters} />}
                    {!data.items.length && !filtering && <EmptyState icon={Server} title="Nenhum ambiente ainda" description="Crie um a partir do repositório de uma central ou com um compose gerenciado (escrito aqui), ou adote um projeto do compose em execução." actionLabel="Novo ambiente" onAction={() => router.push(ENVIRONMENT_NEW_PATH)} />}
                    {GROUPS.filter((group) => groups[group.machine].length).map(({ machine, title, icon: Icon }) => (
                        <section key={machine} aria-label={title} className="space-y-3">
                            <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                                <Icon className="h-4 w-4" aria-hidden /> {title}
                                <span className="font-normal text-muted-foreground">{groups[machine].length}</span>
                            </h2>
                            <ul className={ENV_CARD_LIST_CLASS}>
                                <AnimatePresence initial={false}>
                                    {groups[machine].map((env) => (
                                        <motion.li key={env.id} layout="position" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.2 }}>
                                            <EnvironmentCard env={env} pcAvailable={data.pcAvailable} serverReason={data.serverAvailable === false ? (data.serverReason ?? "O Servidor do Opex não está pronto") : null} linkHost={linkHost} capacity={data.hosts?.[machine] ?? null} clock={clock} onIntent={(intent) => onIntent(env, intent)} />
                                        </motion.li>
                                    ))}
                                </AnimatePresence>
                            </ul>
                        </section>
                    ))}
                    <UnmanagedList projects={filtered.unmanaged} onAdopt={(project) => setDialog({ kind: "adopt", project })} />
                </>
            )}
            <DeleteEnvironmentDialog env={dialog?.kind === "delete" ? dialog.env : null} onClose={() => setDialog(null)} />
            <MoveDialog env={dialog?.kind === "move" ? dialog.env : null} pcAvailable={data?.pcAvailable ?? false} pcReason={data?.pcReason ?? null} onClose={() => setDialog(null)} onStarted={openDeploy} />
            <DeployHistoryDialog env={dialog?.kind === "history" ? dialog.env : null} onClose={() => setDialog(null)} onOpenDeploy={openDeploy} />
            <DeployDialog deployId={deployId} onClose={closeDeploy} onEnvironmentLogs={openEnvironmentLogs} canOpenEnvironmentLogs={canOpenEnvironmentLogs} />
            {logsFor && <EnvironmentLogsLauncher key={`${logsFor.opening}:${logsFor.id}`} environmentId={logsFor.id} name={logsFor.name} onLoaded={onEnvironmentLogsLoaded} onClose={() => setLogsFor(null)} />}
            <ComposeDialog env={dialog?.kind === "compose" ? (data?.items.find((item) => item.id === dialog.env.id) ?? dialog.env) : null} onClose={() => setDialog(null)} />
            <AdoptDialog project={dialog?.kind === "adopt" ? dialog.project : null} onClose={() => setDialog(null)} />
        </div>
    )
}

/** Página `/ambientes`. */
export function EnvironmentsPage() {
    return <EnvironmentsContent />
}
