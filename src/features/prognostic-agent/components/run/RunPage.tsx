"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { AnimatePresence, motion } from "framer-motion"
import { Ban, Loader2, RotateCcw, SearchX } from "lucide-react"
import { EmptyState } from "@/components/feedback/EmptyState"
import { ErrorState } from "@/components/feedback/ErrorState"
import { AgentPageFrame } from "@/components/list/AgentPageFrame"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { useNow } from "@/hooks/useNow"
import { urlFilterCodecs, useUrlFilters, type UrlFilterSchema } from "@/hooks/useUrlFilters"
import { apiErrorCode, apiErrorMessage } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import { agentDef } from "@/features/agent-metrics/catalog"
import { useReturnTarget } from "@/features/observability/components/ReturnLink"
import { isActiveStatus, PROGNOSTIC_AGENT_PATH, prognosticRunPath, RUNS_TAB, STAGE_LABELS } from "../../constants"
import { formatWindow, runElapsed } from "../../format"
import { useCancelRun, usePrognosticRealtime, useRetryRun, useRun } from "../../hooks/usePrognostic"
import { CORRECTIONS_TAB } from "../../monitor/paths"
import type { RunDetailDto } from "../../types"
import { RunStatusBadge } from "../badges"
import { CorrectionsTab } from "./CorrectionsTab"
import { ExecutionTab } from "./ExecutionTab"
import { FindingsTab } from "./FindingsTab"
import { HistoryTab } from "./HistoryTab"
import { MetricsTab } from "./MetricsTab"
import { OverviewTab } from "./OverviewTab"
import { ProposalsTab } from "./ProposalsTab"

const TABS = {
    "visao-geral": { label: "Visão geral", View: OverviewTab },
    achados: { label: "Achados", View: FindingsTab },
    metricas: { label: "Métricas", View: MetricsTab },
    [CORRECTIONS_TAB]: { label: "Correções", View: CorrectionsTab },
    propostas: { label: "Propostas", View: ProposalsTab },
    execucao: { label: "Execução", View: ExecutionTab },
    historico: { label: "Histórico", View: HistoryTab },
}
type TabId = keyof typeof TABS
const TAB_IDS = Object.keys(TABS) as TabId[]
const TAB_DEFAULTS: { aba: TabId } = { aba: "visao-geral" }
const TAB_SCHEMA: UrlFilterSchema<{ aba: TabId }> = { aba: urlFilterCodecs.string(TAB_IDS) }

const BACK = `${PROGNOSTIC_AGENT_PATH}?aba=${RUNS_TAB}`

/** Página de uma análise (`/agente-prognostico/analises/[id]`), com o andamento ao vivo. */
export function RunPage({ id }: { id: string }) {
    usePrognosticRealtime()
    const router = useRouter()
    const query = useRun(id)
    if (query.isLoading) return <RunPageSkeleton />
    if (query.data) return <RunContent key={id} run={query.data} />
    if (apiErrorCode(query.error) === "RUN_NOT_FOUND") return <EmptyState icon={SearchX} title="Análise não encontrada" description="Confira o endereço ou escolha outra análise." actionLabel="Ver as análises" onAction={() => router.push(BACK)} />
    return <ErrorState title="Não foi possível carregar a análise" description={apiErrorMessage(query.error, "Tente novamente.")} onRetry={() => void query.refetch()} />
}

function RunContent({ run }: { run: RunDetailDto }) {
    const [{ aba }, setTab] = useUrlFilters(TAB_DEFAULTS, TAB_SCHEMA)
    const now = useNow(1_000, isActiveStatus(run.status))
    const back = useReturnTarget() ?? { href: BACK, label: "Voltar para as análises" }
    const { View } = TABS[aba]
    const counts: Partial<Record<TabId, number>> = { achados: run.report?.findings.length, metricas: run.facts.length, [CORRECTIONS_TAB]: run.comparisons.length, propostas: run.proposalsList.length }
    return (
        <AgentPageFrame
            id="prognostic-run"
            icon={agentDef("prognostico").icon}
            title={`${run.epic.code} · ${run.epic.title}`}
            description={`Análise de ${formatWindow(run.window)} · ${runElapsed(run, now)}`}
            backHref={back.href}
            backLabel={back.label}
            actions={<RunActions run={run} />}
            notice={<RunNotice run={run} />}
            tabs={TAB_IDS.map((value) => ({ value, label: counts[value] ? `${TABS[value].label} (${counts[value]})` : TABS[value].label }))}
            tab={aba}
            onTabChange={(value) => setTab({ aba: value as TabId })}
        >
            <View run={run} />
        </AgentPageFrame>
    )
}

function RunNotice({ run: { message, status, failedStage, retryOf, retriedBy } }: { run: RunDetailDto }) {
    return (
        <AnimatePresence initial={false}>
            {(message || retryOf || retriedBy) && (
                <motion.div key="notice" role="status" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.2 }} className="space-y-1 overflow-hidden text-sm">
                    {message && (
                        <p className={status === "failed" ? "break-words text-destructive" : "break-words"}>
                            {failedStage && `${STAGE_LABELS[failedStage]}: `}
                            {message}
                        </p>
                    )}
                    <p className="flex flex-wrap gap-x-4 text-muted-foreground">
                        {retryOf && (
                            <Link href={prognosticRunPath(retryOf)} className="underline underline-offset-4">
                                Ver a tentativa anterior
                            </Link>
                        )}
                        {retriedBy && (
                            <Link href={prognosticRunPath(retriedBy)} className="underline underline-offset-4">
                                Ver a nova tentativa
                            </Link>
                        )}
                    </p>
                </motion.div>
            )}
        </AnimatePresence>
    )
}

function RunActions({ run: { id, status, canCancel, canRetry } }: { run: RunDetailDto }) {
    const router = useRouter()
    const cancel = useCancelRun(id)
    const retry = useRetryRun(id)
    const [confirming, setConfirming] = useState(false)
    /** Cliques repetidos levam à mesma tentativa. */
    const [retryKey] = useState(randomId)
    return (
        <>
            <RunStatusBadge status={status} />
            {canCancel && (
                <Button type="button" variant="outline" size="sm" className="h-9" onClick={() => setConfirming(true)}>
                    <Ban aria-hidden /> Cancelar
                </Button>
            )}
            {canRetry && (
                <Button type="button" size="sm" className="h-9" disabled={retry.isPending || retry.isSuccess} onClick={() => retry.mutate(retryKey, { onSuccess: ({ id: next }) => router.push(prognosticRunPath(next)) })}>
                    {retry.isPending ? <Loader2 className="animate-spin" aria-hidden /> : <RotateCcw aria-hidden />} Tentar de novo
                </Button>
            )}
            <ConfirmDialog
                open={confirming}
                onOpenChange={setConfirming}
                title="Cancelar esta análise?"
                description="O agente para e nada do que ele produziu até aqui vira resultado. O consumo já feito continua registrado."
                confirmLabel="Cancelar análise"
                variant="destructive"
                pending={cancel.isPending}
                onConfirm={() => cancel.mutate(undefined, { onSettled: () => setConfirming(false) })}
            />
        </>
    )
}

const RunPageSkeleton = () => (
    <div className="space-y-4" aria-busy="true" aria-label="Carregando a análise">
        <div className="flex items-center gap-3">
            <Skeleton className="h-9 w-9 shrink-0" />
            <Skeleton className="h-10 w-10 shrink-0 rounded-lg" />
            <div className="min-w-0 flex-1 space-y-2">
                <Skeleton className="h-6 w-64 max-w-full md:h-8" />
                <Skeleton className="h-4 w-72 max-w-full" />
            </div>
        </div>
        <Skeleton className="h-9 w-full rounded-lg" />
        <Skeleton className="h-40 w-full rounded-xl" />
        <Skeleton className="h-64 w-full rounded-xl" />
    </div>
)
