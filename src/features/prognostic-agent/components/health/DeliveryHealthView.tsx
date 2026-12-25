"use client"

import type { ReactNode } from "react"
import Link from "next/link"
import { motion } from "framer-motion"
import { Activity } from "lucide-react"
import { ErrorState } from "@/components/feedback/ErrorState"
import { listContainer, listItem } from "@/components/motion/presets"
import { Button } from "@/components/ui/button"
import { Disclosure } from "@/components/ui/disclosure"
import { Skeleton } from "@/components/ui/skeleton"
import { formatMoment } from "@/features/observability/format"
import { useWithReturn } from "@/features/observability/hooks/useWithReturn"
import { COVERAGE_LABELS } from "@/features/observability/logic/coverage"
import { useOpenTelemetry } from "@/features/telemetry/hooks/useOpenTelemetry"
import { apiErrorMessage } from "@/lib/api"
import { CONFIDENCE_LABELS, HEALTH_LABELS, prognosticRunPath, RUN_STATUS_LABELS } from "../../constants"
import { formatWindow } from "../../format"
import { useDeliveryHealth } from "../../hooks/usePrognostic"
import type { DeliveryHealthDto } from "../../types"
import { HealthBadge } from "../badges"
import { FactList, FindingArticle } from "../FindingArticle"
import { ProposalActions } from "../proposals/ProposalActions"
import { ProposalBadges } from "../proposals/ProposalText"

const Section = ({ title, count, children }: { title: string; count?: number; children: ReactNode }) => (
    <section className="space-y-2">
        <h3 className="text-xs font-semibold text-muted-foreground">
            {title} {count !== undefined && <span className="font-mono font-normal">{count}</span>}
        </h3>
        {children}
    </section>
)

const LINK = "text-primary underline-offset-4 hover:underline"

interface DeliveryHealthViewProps {
    epicId: string
    /** A tarefa principal mostra só o que as análises deixaram no épico. */
    taskId: string
    /** Por que o épico não aceita tarefas agora; `null` = aceita. */
    blocked?: string | null
    onAnalyze?: () => void
}

/** Saúde de uma entrega: situação, base, achados, propostas e histórico das análises. */
export function DeliveryHealthView({ epicId, taskId, blocked, onAnalyze }: DeliveryHealthViewProps) {
    const query = useDeliveryHealth(epicId, taskId)
    useOpenTelemetry("prognostic.findings.open", query.status, query.error)
    if (!query.data)
        return query.isError ? (
            <ErrorState title="Não foi possível carregar a saúde" description={apiErrorMessage(query.error, "Tente novamente.")} onRetry={() => void query.refetch()} />
        ) : (
            <div role="status" aria-label="Carregando a saúde" className="space-y-4">
                <Skeleton className="h-6 w-28" />
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-9 w-40" />
                <Skeleton className="h-32 w-full" />
            </div>
        )
    return (
        <div className="space-y-5">
            {query.isError && <p className="text-xs text-(--chart-negative-3)">Não foi possível atualizar. Os dados podem estar desatualizados.</p>}
            <Situation data={query.data} root={taskId === epicId} />
            {onAnalyze && (
                <Button type="button" size="sm" variant="outline" onClick={onAnalyze}>
                    <Activity aria-hidden /> {taskId === epicId ? "Analisar o épico" : "Analisar esta entrega"}
                </Button>
            )}
            <Details data={query.data} blocked={blocked} />
        </div>
    )
}

function Situation({ data: { health, source }, root }: { data: DeliveryHealthDto; root: boolean }) {
    const withReturn = useWithReturn()
    if (root) return <p className="text-sm text-muted-foreground">A saúde é avaliada em cada entrega. Aqui ficam os achados que as análises não puderam atribuir a uma delas.</p>
    if (!health) return <p className="text-sm text-muted-foreground">Esta tarefa não entra na avaliação do épico.</p>
    const { state, reason, result, coverage, confidence, lastAttempt } = health
    return (
        <div className="space-y-2 text-sm">
            <HealthBadge state={state} />
            <p className="break-words">{reason}</p>
            {result && (
                <p className="text-xs text-muted-foreground">
                    Último resultado: {HEALTH_LABELS[result.state].toLowerCase()}
                    {source && source.runId === result.runId ? `, dados de ${formatWindow(source.window)}` : `, em ${formatMoment(result.at)}`}
                    {coverage && ` · ${COVERAGE_LABELS[coverage.state].toLowerCase()}`}
                    {confidence && ` · confiança ${CONFIDENCE_LABELS[confidence].toLowerCase()}`}
                </p>
            )}
            {result && (
                <Link href={withReturn(prognosticRunPath(result.runId))} className={`${LINK} text-xs`}>
                    Abrir o relatório
                </Link>
            )}
            {lastAttempt && (
                <p className="text-xs text-(--chart-negative-3)">
                    A tentativa de {formatMoment(lastAttempt.at)} não trouxe resultado novo ({RUN_STATUS_LABELS[lastAttempt.status].toLowerCase()}).{" "}
                    <Link href={withReturn(prognosticRunPath(lastAttempt.runId))} className="underline underline-offset-4">
                        Ver o motivo
                    </Link>
                </p>
            )}
        </div>
    )
}

function Details({ data: { findings, indicators, missing, proposals, history, expiredFacts, source }, blocked }: { data: DeliveryHealthDto; blocked?: string | null }) {
    const withReturn = useWithReturn()
    return (
        <motion.div variants={listContainer} initial="hidden" animate="visible" className="space-y-5">
            {missing.length > 0 && (
                <Section title="O que faltou medir">
                    <ul className="list-disc space-y-1 pl-5 text-sm">
                        {missing.map(({ code, message }) => (
                            <li key={`${code}:${message}`}>{message}</li>
                        ))}
                    </ul>
                </Section>
            )}
            <Section title="Achados" count={findings.length}>
                {findings.length === 0 && <p className="text-sm text-muted-foreground">{source ? "Nenhum achado na última análise." : "Nenhuma análise concluída."}</p>}
                {findings.map(({ finding, facts }) => (
                    <motion.div key={finding.id} variants={listItem} className="rounded-lg border p-3">
                        <FindingArticle finding={finding} facts={new Map([...indicators, ...facts].map((fact) => [fact.id, fact]))} expired={expiredFacts} />
                    </motion.div>
                ))}
            </Section>
            {indicators.length > 0 && (
                <Disclosure label={`Indicadores do período (${indicators.length})`} openLabel="Ocultar indicadores">
                    <FactList facts={indicators} expired={expiredFacts} />
                </Disclosure>
            )}
            {proposals.length > 0 && (
                <Section title="Propostas e tarefas" count={proposals.length}>
                    {proposals.map((proposal) => (
                        <motion.div key={proposal.id} variants={listItem} className="space-y-2.5 rounded-lg border p-3">
                            <p className="break-words text-sm font-medium">{proposal.title}</p>
                            <ProposalBadges proposal={proposal} />
                            <ProposalActions proposal={proposal} blocked={blocked} />
                        </motion.div>
                    ))}
                </Section>
            )}
            <Section title="Histórico das análises" count={history.length}>
                {history.length === 0 && <p className="text-sm text-muted-foreground">Nenhuma análise ainda.</p>}
                <ul className="divide-y">
                    {history.map(({ runId, status, state, reason, window }) => (
                        <li key={runId} className="space-y-1 py-2.5 text-sm">
                            <div className="flex items-center justify-between gap-2">
                                <Link href={withReturn(prognosticRunPath(runId))} className={LINK}>
                                    {formatWindow(window)}
                                </Link>
                                {state ? <HealthBadge state={state} /> : <span className="text-xs text-muted-foreground">{RUN_STATUS_LABELS[status]}</span>}
                            </div>
                            {reason && <p className="break-words text-xs text-muted-foreground">{reason}</p>}
                        </li>
                    ))}
                </ul>
            </Section>
        </motion.div>
    )
}
