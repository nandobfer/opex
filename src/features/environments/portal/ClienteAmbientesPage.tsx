"use client"

import { useCallback, useState } from "react"
import { AnimatePresence, motion, useReducedMotion } from "framer-motion"
import { RefreshCw, SearchX, Server } from "lucide-react"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/feedback/EmptyState"
import { ErrorState } from "@/components/feedback/ErrorState"
import { useUrlFilters } from "@/hooks/useUrlFilters"
import { apiErrorMessage } from "@/lib/api"
import { useClientePortal } from "@/features/orcamentos/portal/ClientePortalContext"
import { PORTAL_ACTION_LABELS, type PortalEnvironmentAction } from "../constants"
import { DEFAULT_PORTAL_ENVIRONMENT_FILTERS, filterPortalEnvironments, hasActivePortalFilters, PORTAL_ENVIRONMENT_FILTER_SCHEMA, PORTAL_ORIGINS, portalMachineOptions } from "../filters"
import { MACHINE_LABELS } from "../schemas"
import type { PortalEnvironmentDto } from "../types"
import { EnvironmentsFiltersBar } from "../components/EnvironmentsFiltersBar"
import { EnvironmentCardSkeleton } from "../components/card/EnvironmentCardSkeleton"
import { ENV_CARD_LIST_CLASS } from "../components/card/environment-card-layout"
import { usePortLinkHost } from "../components/card/usePortLinkHost"
import { EnvironmentDeploysApiProvider } from "../components/deploys-api"
import { portLinkHost } from "../container-ports"
import { PortalEnvironmentCard, type PortalCardIntent } from "./PortalEnvironmentCard"
import { PortalEnvironmentDialogs, type PortalDialogState } from "./PortalEnvironmentDialogs"
import { usePortalDeploysApi, usePortalEnvironmentAction, usePortalEnvironmentLogs, usePortalEnvironments, usePortalEnvironmentsRealtime } from "./hooks"

/** Ações que tiram o ambiente do ar por um tempo: pedem confirmação explícita. */
const CONFIRM: Partial<Record<PortalEnvironmentAction, (env: PortalEnvironmentDto) => { title: string; description: string }>> = {
    deploy: (env) => ({
        title: `Implantar ${env.name}?`,
        description: env.ref
            ? `O código mais recente da ref ${env.ref} é publicado neste ambiente. Ele pode ficar fora do ar por alguns instantes.`
            : "O ambiente é reconstruído e publicado novamente. Ele pode ficar fora do ar por alguns instantes.",
    }),
    down: (env) => ({ title: `Derrubar ${env.name}?`, description: "Os containers do ambiente são removidos e ele fica fora do ar até ser levantado ou implantado de novo. Os dados (volumes) são mantidos." }),
    restart: (env) => ({ title: `Reiniciar ${env.name}?`, description: "Os serviços do ambiente são reiniciados e ficam fora do ar por alguns instantes." }),
}

/** Portal do cliente: ambientes dos repositórios do cliente (todos veem o estado, o uso, os logs e os deploys; o admin age). */
export function ClienteAmbientesPage() {
    const { isAdmin } = useClientePortal()
    const query = usePortalEnvironments()
    const action = usePortalEnvironmentAction()
    const logsRead = usePortalEnvironmentLogs()
    const deploysApi = usePortalDeploysApi()
    usePortalEnvironmentsRealtime()
    const [dialog, setDialogState] = useState<PortalDialogState>(null)
    // Cada troca de diálogo (abrir, fechar ou trocar o deploy) é uma abertura nova: os logs pedidos antes não a fecham.
    const [opening, setOpening] = useState(0)
    const setDialog = useCallback((next: PortalDialogState) => {
        setOpening((value) => value + 1)
        setDialogState(next)
    }, [])
    const [logs, setLogs] = useState<{ name: string; output: string } | null>(null)
    const reduced = useReducedMotion()
    const [confirm, setConfirm] = useState<{ env: PortalEnvironmentDto; action: PortalEnvironmentAction } | null>(null)
    const items = query.data ?? []
    // Filtros (OPE-265): os do dono sobre o que o portal mostra, na URL.
    const [filters, setFilters, resetFilters] = useUrlFilters(DEFAULT_PORTAL_ENVIRONMENT_FILTERS, PORTAL_ENVIRONMENT_FILTER_SCHEMA)
    const filtered = filterPortalEnvironments(items, filters)
    const nothingFound = items.length > 0 && filtered.length === 0 && hasActivePortalFilters(filters)
    const pageHost = usePortLinkHost(null)
    // Host dos links por ambiente (OPE-242): o configurado do servidor dele; num remoto sem endereço público, sem link.
    const linkHostOf = (env: PortalEnvironmentDto) => (env.portLinks === false ? "" : portLinkHost(env.portLinkHost, pageHost))

    const request = (env: PortalEnvironmentDto, next: PortalEnvironmentAction) => {
        if (CONFIRM[next]) setConfirm({ env, action: next })
        else action.mutate({ id: env.id, action: next })
    }
    const intent = (env: PortalEnvironmentDto, next: PortalCardIntent) => {
        if (next.kind === "action") request(env, next.action)
        else if (next.kind === "history") setDialog({ kind: "history", env: { id: env.id, name: env.name } })
        else if (next.kind === "open-deploy") setDialog({ kind: "deploy", deployId: next.deployId })
        else logsRead.mutate({ id: env.id }, { onSuccess: (output) => setLogs({ name: env.name, output }) })
    }
    const confirmText = confirm ? CONFIRM[confirm.action]?.(confirm.env) : null

    return (
        <EnvironmentDeploysApiProvider value={deploysApi}>
        <motion.section initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }} className="space-y-5">
            <header className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
                <div>
                    <h1 className="text-lg font-semibold md:text-2xl">Ambientes</h1>
                    <p className="text-sm text-muted-foreground">{isAdmin ? "Estado, uso e logs dos ambientes dos seus repositórios; implante, levante, derrube ou reinicie quando precisar." : "Estado, uso e logs dos ambientes dos seus repositórios."}</p>
                </div>
                <Button type="button" variant="outline" size="sm" className="h-9 gap-2" onClick={() => void query.refetch()} disabled={query.isFetching}>
                    <RefreshCw className="h-4 w-4" aria-hidden /> Atualizar
                </Button>
            </header>

            <EnvironmentsFiltersBar
                filters={filters}
                setFilters={setFilters}
                onClear={resetFilters}
                total={filtered.length}
                machineOptions={portalMachineOptions(items, MACHINE_LABELS.pc)}
                origins={PORTAL_ORIGINS}
                searchPlaceholder="Buscar por nome, serviço ou porta"
            />

            {query.isLoading ? (
                <EnvironmentCardSkeleton cards={2} />
            ) : query.error ? (
                <ErrorState title="Não foi possível carregar os ambientes" description={apiErrorMessage(query.error, "Tente novamente.")} onRetry={() => void query.refetch()} />
            ) : items.length === 0 ? (
                <EmptyState icon={Server} title="Nenhum ambiente" description="Os ambientes dos seus repositórios aparecerão aqui quando forem criados." actionLabel="Atualizar" onAction={() => void query.refetch()} />
            ) : nothingFound ? (
                <EmptyState icon={SearchX} title="Nenhum ambiente com estes filtros" description="Ajuste a busca, a máquina, a situação ou a origem." actionLabel="Limpar filtros" onAction={resetFilters} />
            ) : (
                <div className={ENV_CARD_LIST_CLASS}>
                    <AnimatePresence initial={false}>
                        {filtered.map((env) => (
                            <motion.div key={env.id} initial={reduced ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={reduced ? { opacity: 0 } : { opacity: 0, y: -6 }} transition={{ duration: 0.18 }}>
                                <PortalEnvironmentCard
                                    env={env}
                                    isAdmin={isAdmin}
                                    linkHost={linkHostOf(env)}
                                    pending={action.isPending && action.variables?.id === env.id}
                                    logsPending={logsRead.isPending && logsRead.variables?.id === env.id}
                                    onIntent={(next) => intent(env, next)}
                                />
                            </motion.div>
                        ))}
                    </AnimatePresence>
                </div>
            )}

            <AlertDialog open={confirm !== null} onOpenChange={(next) => !next && setConfirm(null)}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>{confirmText?.title}</AlertDialogTitle>
                        <AlertDialogDescription>{confirmText?.description}</AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Cancelar</AlertDialogCancel>
                        <AlertDialogAction
                            onClick={() => {
                                const target = confirm
                                setConfirm(null)
                                if (target) action.mutate({ id: target.env.id, action: target.action })
                            }}
                        >
                            {confirm ? PORTAL_ACTION_LABELS[confirm.action] : ""}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
            <PortalEnvironmentDialogs dialog={dialog} opening={opening} onDialog={setDialog} items={items} logs={logs} onCloseLogs={() => setLogs(null)} />
        </motion.section>
        </EnvironmentDeploysApiProvider>
    )
}
