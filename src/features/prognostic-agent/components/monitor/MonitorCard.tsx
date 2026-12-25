"use client"

import { useState } from "react"
import Link from "next/link"
import { AnimatePresence, motion } from "framer-motion"
import { Loader2, Pause, Play, Power, Radar, SearchCheck, Settings2 } from "lucide-react"
import { ErrorState } from "@/components/feedback/ErrorState"
import { formatMetricValue } from "@/components/metrics/format"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { apiErrorMessage } from "@/lib/api"
import { formatCount, formatMoment } from "@/features/observability/format"
import { prognosticRunPath, RUN_STATUS_LABELS } from "../../constants"
import { useBillingConsent } from "../../hooks/useBillingConsent"
import { useMonitor, useMonitorActions, useMonitorRealtime } from "../../hooks/useMonitor"
import { WAIT_LABELS } from "../../monitor/constants"
import { epicCyclesPath } from "../../monitor/paths"
import type { MonitorDto } from "../../monitor/types"
import { MonitorBadge } from "../badges"
import { InfoList } from "../InfoList"
import { BillingField } from "./BillingField"
import { MonitorFormDialog } from "./MonitorFormDialog"
import { MonitorNotices } from "./MonitorNotices"

interface MonitorCardProps {
    epicId: string
    /** Épico arquivado: não pode ser acompanhado. */
    archived?: boolean
    /** Fora da tela dos ciclos, mostra o caminho até eles. */
    linkCycles?: boolean
}

/** Acompanhamento contínuo de um épico: situação, próxima avaliação, gasto do mês e ações. */
export function MonitorCard({ epicId, archived = false, linkCycles = false }: MonitorCardProps) {
    useMonitorRealtime(epicId)
    const query = useMonitor(epicId)
    return (
        <Card>
            <CardHeader className="flex-row flex-wrap items-center gap-2 space-y-0">
                <CardTitle className="text-base">Acompanhamento</CardTitle>
                {query.data && <MonitorBadge state={query.data.state} />}
            </CardHeader>
            <CardContent>
                {query.data ? (
                    <Content monitor={query.data} archived={archived} linkCycles={linkCycles} />
                ) : query.isError ? (
                    <ErrorState title="Não foi possível carregar o acompanhamento" description={apiErrorMessage(query.error, "Tente novamente.")} onRetry={() => void query.refetch()} />
                ) : (
                    <div className="space-y-4" aria-busy="true" aria-label="Carregando o acompanhamento">
                        <Skeleton className="h-5 w-full" />
                        <Skeleton className="h-9 w-40" />
                    </div>
                )}
            </CardContent>
        </Card>
    )
}

function Content({ monitor, archived, linkCycles }: { monitor: MonitorDto } & Required<Omit<MonitorCardProps, "epicId">>) {
    const { epicId, state, notices } = monitor
    const [editing, setEditing] = useState(false)
    const enabled = state !== "disabled"
    return (
        <div className="space-y-4">
            <AnimatePresence initial={false} mode="wait">
                <motion.div key={enabled ? "on" : "off"} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }} className="space-y-4">
                    {enabled ? (
                        <Active monitor={monitor} onEdit={() => setEditing(true)} />
                    ) : archived ? (
                        <p className="text-sm text-muted-foreground">Um épico arquivado não é acompanhado. Retome o desenvolvimento para ativar.</p>
                    ) : (
                        <>
                            <p className="text-sm text-muted-foreground">O Opex reavalia o épico sozinho quando há dados novos, inclusive depois da entrega, e mostra se cada correção funcionou.</p>
                            <Button type="button" size="sm" onClick={() => setEditing(true)}>
                                <Radar aria-hidden /> Acompanhar
                            </Button>
                        </>
                    )}
                </motion.div>
            </AnimatePresence>
            <MonitorNotices epicId={epicId} notices={notices} />
            {linkCycles && (
                <Button asChild variant="link" size="sm" className="h-auto p-0">
                    <Link href={epicCyclesPath(epicId)}>Ver análises e ciclos</Link>
                </Button>
            )}
            {editing && <MonitorFormDialog monitor={monitor} onClose={() => setEditing(false)} />}
        </div>
    )
}

function Active({ monitor, onEdit }: { monitor: MonitorDto; onEdit: () => void }) {
    const { epicId, state, config, nextAt, publicationAt, wait, checkedAt, checks, lastRun, activeRunId, spend, billing, authorized, retry, engine } = monitor
    const { setPaused, disable, authorize, check } = useMonitorActions(epicId)
    const [confirming, setConfirming] = useState(false)
    const { accepted, accept } = useBillingConsent(billing)
    const paused = state === "paused"
    // Sem base em nenhuma entrega, o que falta em cada uma é a informação útil.
    const lacking = state === "collecting" ? checks.filter(({ ready }) => !ready) : []
    const usd = spend.usd === null ? "custo não confirmado" : formatMetricValue(spend.usd, "usd")
    return (
        <>
            <InfoList
                items={[
                    { label: "Próxima avaliação", value: paused ? "Pausada" : nextAt ? `${formatMoment(nextAt)}${publicationAt ? ", depois da publicação" : ""}` : activeRunId ? "Quando a análise atual terminar" : "Aguardando você" },
                    {
                        label: "Última análise",
                        value: lastRun ? (
                            <Link href={prognosticRunPath(lastRun.id)} className="underline underline-offset-4">
                                {RUN_STATUS_LABELS[lastRun.status]} em {formatMoment(lastRun.at)}
                            </Link>
                        ) : (
                            "Nenhuma ainda"
                        ),
                    },
                    // Com o padrão trocado no meio, a tentativa e o próximo ciclo têm origens diferentes.
                    ...(retry
                        ? [
                              { label: "Nova tentativa pendente", value: `${retry.providerLabel} · ${retry.modelLabel}, a configuração da análise que falhou` },
                              { label: "Próximo ciclo", value: `${engine.providerLabel} · ${engine.modelLabel}` },
                          ]
                        : []),
                    { label: "Tokens no mês", value: `${formatCount(spend.tokens)}${config ? ` de ${formatCount(config.monthlyTokens)}` : ""}` },
                    { label: "Custo no mês", value: config?.monthlyUsd ? `${usd} de ${formatMetricValue(config.monthlyUsd, "usd")}` : usd },
                    { label: "Última conferência", value: checkedAt ? formatMoment(checkedAt) : "Ainda não conferido" },
                ]}
            />
            {wait && !paused && (
                <p role="status" className="break-words text-sm">
                    <span className="font-medium">{WAIT_LABELS[wait.reason]}:</span> {wait.message}
                </p>
            )}
            {lacking.length > 0 && (
                <ul className="divide-y rounded-lg border px-3" aria-label="O que falta em cada entrega">
                    {lacking.map(({ taskId, code, title, count, missing }) => (
                        <li key={taskId ?? "epic"} className="py-2 text-sm">
                            <p className="break-words">
                                {code && <span className="font-mono text-xs text-muted-foreground">{code}</span>} {title}
                            </p>
                            <p className="text-xs text-muted-foreground">{missing[0]?.message ?? `${formatCount(count)} medições no período`}</p>
                        </li>
                    ))}
                </ul>
            )}
            {!authorized && (
                <div className="space-y-2">
                    <p className="text-sm">{billing && retry ? "A cobrança do próximo ciclo mudou e precisa da sua autorização. A tentativa pendente só roda com a origem dela autorizada; se não for a mesma, ela é encerrada e o próximo ciclo segue." : billing ? "A origem da cobrança mudou. Nenhuma análise automática roda até você autorizar a nova." : "Não foi possível ler a origem da cobrança agora. A sua autorização não mudou."}</p>
                    <BillingField monitor={monitor} accepted={accepted !== null} onAccept={accept} disabled={authorize.isPending} />
                    {billing && (
                        <Button type="button" size="sm" disabled={!accepted || authorize.isPending} onClick={() => accepted && authorize.mutate(accepted, { onSuccess: () => accept(false) })}>
                            {authorize.isPending && <Loader2 className="animate-spin" aria-hidden />} Autorizar cobrança
                        </Button>
                    )}
                </div>
            )}
            <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="outline" disabled={setPaused.isPending} onClick={() => setPaused.mutate(!paused)}>
                    {paused ? <Play aria-hidden /> : <Pause aria-hidden />} {paused ? "Retomar" : "Pausar"}
                </Button>
                <Button type="button" size="sm" variant="outline" disabled={check.isPending} onClick={() => check.mutate()}>
                    {check.isPending ? <Loader2 className="animate-spin" aria-hidden /> : <SearchCheck aria-hidden />} Conferir dados
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={onEdit}>
                    <Settings2 aria-hidden /> Configurar
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => setConfirming(true)}>
                    <Power aria-hidden /> Desativar
                </Button>
            </div>
            <ConfirmDialog
                open={confirming}
                onOpenChange={setConfirming}
                title="Desativar o acompanhamento?"
                description="O épico deixa de ser reavaliado sozinho. As análises, os ciclos e a configuração continuam guardados."
                confirmLabel="Desativar"
                variant="destructive"
                pending={disable.isPending}
                onConfirm={() => disable.mutate(undefined, { onSettled: () => setConfirming(false) })}
            />
        </>
    )
}
