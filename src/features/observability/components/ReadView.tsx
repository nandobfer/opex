"use client"

import type { ReactNode } from "react"
import { AnimatePresence, motion } from "framer-motion"
import type { UseQueryResult } from "@tanstack/react-query"
import { Info, TriangleAlert } from "lucide-react"
import { ErrorState } from "@/components/feedback/ErrorState"
import { PanelMessage } from "@/components/metrics/PanelMessage"
import { Badge } from "@/components/ui/badge"
import { InfoTooltip } from "@/components/ui/info-tooltip"
import { apiErrorMessage } from "@/lib/api"
import { cn } from "@/lib/utils"
import { formatMoment, formatRate } from "../format"
import { COVERAGE_HINTS, COVERAGE_LABELS } from "../logic/coverage"
import type { ObservabilityEnvelope, SourceId } from "../types"

const SOURCE_LABELS: Record<SourceId, string> = { mongodb: "Histórico do Opex", prometheus: "Prometheus", umami: "Umami", github: "GitHub" }

/** Com que base os números foram lidos: janela, coleta, fontes fora do ar e lacunas. */
export function ReadNotice({ envelope }: { envelope: ObservabilityEnvelope<unknown> }) {
    const { coverage, window, approximate, sources, gaps } = envelope
    const failing = sources.filter(({ state }) => state !== "ok")
    return (
        <div className="space-y-2" data-evidence-id={envelope.evidenceId}>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
                <span>
                    {formatMoment(window.from)} a {formatMoment(window.to)}
                </span>
                {coverage.state !== "unknown" && (
                    <Badge variant="outline" className="gap-1.5 font-medium">
                        <span className={cn("h-1.5 w-1.5 rounded-full", coverage.state === "ok" || coverage.state === "unused" ? "bg-primary" : "bg-(--chart-negative-3)")} aria-hidden />
                        {COVERAGE_LABELS[coverage.state]}
                        {coverage.ratio !== null && ` · ${formatRate(coverage.state === "partial" ? Math.min(coverage.ratio, 0.999) : coverage.ratio)}`}
                        <InfoTooltip label="a coleta" text={COVERAGE_HINTS[coverage.state]} />
                    </Badge>
                )}
                {approximate && (
                    <span className="inline-flex items-center gap-1">
                        Contagem estimada <InfoTooltip label="a contagem estimada" text="Parte das medições vem do Prometheus, que calcula o aumento entre duas coletas. Pequenas diferenças são esperadas." />
                    </span>
                )}
                <span className="font-mono text-[11px]">{envelope.evidenceId}</span>
            </div>
            {failing.map(({ id, message }) => (
                <PanelMessage key={id} icon={TriangleAlert} tone="warning" title={`${SOURCE_LABELS[id]} não respondeu por completo`} description={message ?? undefined} />
            ))}
            {gaps.length > 0 && (
                <ul className="space-y-1 text-xs text-muted-foreground" aria-label="O que falta nestes dados">
                    {gaps.map(({ message }) => (
                        <li key={message} className="flex gap-1.5">
                            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden /> {message}
                        </li>
                    ))}
                </ul>
            )}
        </div>
    )
}

interface ReadViewProps<T> {
    query: UseQueryResult<ObservabilityEnvelope<T>>
    skeleton: ReactNode
    /** Sem a moldura (ex.: a lista de projetos, que não tem período). */
    bare?: boolean
    children: (data: T, envelope: ObservabilityEnvelope<T>) => ReactNode
}

/** Carregando, erro ou dados de uma consulta, com a base dos números no topo. */
export function ReadView<T>({ query, skeleton, bare = false, children }: ReadViewProps<T>) {
    const envelope = query.data
    const view = envelope ? "ready" : query.isError ? "error" : "loading"
    return (
        <AnimatePresence mode="wait" initial={false}>
            <motion.div key={view} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
                {view === "loading" && skeleton}
                {view === "error" && <ErrorState title="Não foi possível consultar as medições" description={apiErrorMessage(query.error, "Tente novamente.")} onRetry={() => void query.refetch()} />}
                {envelope && (
                    <motion.div animate={{ opacity: query.isPlaceholderData ? 0.6 : 1 }} transition={{ duration: 0.15 }} className="space-y-4" aria-busy={query.isPlaceholderData}>
                        {query.isError && <PanelMessage icon={TriangleAlert} tone="warning" title="Mostrando a última leitura" description={apiErrorMessage(query.error, "A atualização falhou.")} />}
                        {!bare && <ReadNotice envelope={envelope} />}
                        {children(envelope.data, envelope)}
                    </motion.div>
                )}
            </motion.div>
        </AnimatePresence>
    )
}
