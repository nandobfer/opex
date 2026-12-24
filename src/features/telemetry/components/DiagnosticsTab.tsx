"use client"

import { useState } from "react"
import Link from "next/link"
import { AnimatePresence, motion } from "framer-motion"
import { format, formatDistanceToNow } from "date-fns"
import { ptBR } from "date-fns/locale"
import { ListTodo } from "lucide-react"
import { TELEMETRY_ENVIRONMENTS, type TelemetryEnvironment } from "@nandobfer/integracoes/telemetria"
import { ErrorState } from "@/components/feedback/ErrorState"
import { Button } from "@/components/ui/button"
import { OptionTabs } from "@/components/ui/option-tabs"
import { RefreshButton } from "@/components/ui/refresh-button"
import { apiErrorMessage } from "@/lib/api"
import { cn } from "@/lib/utils"
import { ENVIRONMENT_LABELS, formatCount, formatMs, releaseText, SOURCE_LABELS } from "../format"
import { useTelemetryDiagnostics, useVerifyTelemetry } from "../hooks/useTelemetryData"
import type { TelemetryDiagnosticsDto, TelemetrySourceDto } from "../types"
import { OperationsTable } from "./OperationsTable"
import { StateBadge } from "./StateBadge"
import { PANEL_CLASS, SOURCE_CARD_CLASS, SOURCES_CLASS, TAB_CLASS, TOOLBAR_CLASS } from "./telemetry-layout"
import { TelemetrySkeleton } from "./TelemetrySkeleton"

const ago = (value: string) => formatDistanceToNow(new Date(value), { addSuffix: true, locale: ptBR })

function SourceCard({ source }: { source: TelemetrySourceDto }) {
    return (
        <article aria-label={SOURCE_LABELS[source.id]} className={SOURCE_CARD_CLASS}>
            <h3 className="text-sm font-semibold">{SOURCE_LABELS[source.id]}</h3>
            <StateBadge state={source.state} />
            {source.message && <p className="text-xs text-muted-foreground">{source.message}</p>}
            <p className="mt-auto text-[11px] text-muted-foreground">
                {[source.lastAt && `Última recepção ${ago(source.lastAt)}`, source.checkedAt && `Verificado ${ago(source.checkedAt)}`].filter(Boolean).join(" · ")}
            </p>
        </article>
    )
}

function TransportPanel({ transport }: { transport: TelemetryDiagnosticsDto["transport"] }) {
    const items = [
        { label: "Lotes recebidos", value: formatCount(transport.batches) },
        { label: "Tempo médio de envio", value: transport.averageSendMs === null ? "—" : formatMs(transport.averageSendMs) },
        { label: "Descartadas por fila cheia", value: formatCount(transport.dropped) },
        { label: "Perdidas por falha de envio", value: formatCount(transport.failed) },
        { label: "Lotes recusados", value: formatCount(transport.rejected) },
        { label: "Lotes acima do limite", value: formatCount(transport.limited) },
    ]
    return (
        <section aria-label="Envio do navegador" className={cn(PANEL_CLASS, "space-y-4 p-4")}>
            <h3 className="text-base font-semibold">Envio do navegador</h3>
            <dl className="grid grid-cols-2 gap-4 md:grid-cols-3">
                {items.map(({ label, value }) => (
                    <div key={label}>
                        <dt className="text-xs text-muted-foreground">{label}</dt>
                        <dd className="text-lg font-semibold tabular-nums">{value}</dd>
                    </div>
                ))}
            </dl>
        </section>
    )
}

function ReleasesPanel({ releases }: { releases: TelemetryDiagnosticsDto["releases"] }) {
    return (
        <section aria-label="Versões medidas" className={cn(PANEL_CLASS, "space-y-3 p-4")}>
            <h3 className="text-base font-semibold">Versões medidas</h3>
            {releases.length === 0 && <p className="text-xs text-muted-foreground">Nenhuma medição no período.</p>}
            <ul className="space-y-2">
                {releases.map((release) => (
                    <li key={release.buildId ?? "sem-versao"} className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                        <span className="font-mono">{releaseText(release) ?? "Versão não identificada"}</span>
                        <span className="text-xs text-muted-foreground">
                            {release.startedAt && `No ar desde ${format(new Date(release.startedAt), "dd/MM 'às' HH:mm", { locale: ptBR })} · `}
                            {formatCount(release.count)} medições
                        </span>
                    </li>
                ))}
            </ul>
        </section>
    )
}

/** O que cada fonte recebeu de um ambiente, por operação. */
export function DiagnosticsTab() {
    const [environment, setEnvironment] = useState<TelemetryEnvironment | undefined>()
    const query = useTelemetryDiagnostics(environment)
    const verify = useVerifyTelemetry()
    const { data } = query
    const selected = environment ?? data?.currentEnvironment ?? null

    return (
        <div className={TAB_CLASS}>
            <div className={TOOLBAR_CLASS}>
                <OptionTabs
                    aria-label="Ambiente"
                    options={TELEMETRY_ENVIRONMENTS.map((value) => ({ value, label: ENVIRONMENT_LABELS[value] }))}
                    value={selected}
                    onChange={setEnvironment}
                    className="w-full md:w-auto"
                />
                <div className="flex flex-wrap items-center gap-2">
                    <Button asChild variant="ghost" size="sm" className="gap-1.5">
                        <Link href="/tarefas">
                            <ListTodo className="h-4 w-4" aria-hidden />
                            Testar em Tarefas
                        </Link>
                    </Button>
                    <RefreshButton label="Verificar agora" onClick={() => verify.mutate()} fetching={verify.isPending} />
                </div>
            </div>
            {query.isError && !data ? (
                <ErrorState title="Não foi possível carregar o diagnóstico" description={apiErrorMessage(query.error, "Tente novamente.")} onRetry={() => void query.refetch()} />
            ) : !data ? (
                <TelemetrySkeleton sources rows={3} />
            ) : (
                <AnimatePresence mode="wait" initial={false}>
                    <motion.div key={data.environment} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.2 }} className="flex min-w-0 flex-col gap-6">
                        <div className={SOURCES_CLASS}>
                            {data.sources.map((source) => (
                                <SourceCard key={source.id} source={source} />
                            ))}
                        </div>
                        <OperationsTable operations={data.operations} hours={data.hours} sampleRate={data.settings.sampleRate} production={data.environment === "production"} />
                        <TransportPanel transport={data.transport} />
                        <ReleasesPanel releases={data.releases} />
                    </motion.div>
                </AnimatePresence>
            )}
        </div>
    )
}
