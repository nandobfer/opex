"use client"

import { format } from "date-fns"
import { ptBR } from "date-fns/locale"
import { TriangleAlert } from "lucide-react"
import { ErrorState } from "@/components/feedback/ErrorState"
import { PanelMessage } from "@/components/metrics/PanelMessage"
import { RefreshButton } from "@/components/ui/refresh-button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { apiErrorMessage } from "@/lib/api"
import { formatCount, releaseText, SOURCE_LABELS, SOURCE_STATES, type StateTone } from "../format"
import { useTelemetryCoverage, useVerifyTelemetry } from "../hooks/useTelemetryData"
import type { TelemetryCoverageDto, TelemetryProjectDto } from "../types"
import { ToneBadge } from "./StateBadge"
import { PANEL_CLASS, TAB_CLASS, TOOLBAR_CLASS } from "./telemetry-layout"
import { TelemetrySkeleton } from "./TelemetrySkeleton"

interface Cell {
    tone: StateTone
    label: string
    detail?: string
}

type SourceId = TelemetryCoverageDto["sources"][number]["id"]

/** Sem uma leitura da fonte, a ausência não quer dizer "sem cadastro". */
function missing(coverage: TelemetryCoverageDto, id: SourceId, label: string): Cell {
    const known = coverage.sources.find((source) => source.id === id)?.state === "receiving"
    return known ? { tone: "warning", label } : { tone: "muted", label: "Não verificado" }
}

export function registrationCells(project: TelemetryProjectDto, coverage: TelemetryCoverageDto): Cell[] {
    return [
        project.prometheus ? { tone: "success", label: "Prometheus" } : missing(coverage, "prometheus", "Sem alvo no Prometheus"),
        project.umami ? { tone: "success", label: "Umami" } : missing(coverage, "umami", "Sem site no Umami"),
    ]
}

export function instrumentationCell(project: TelemetryProjectDto, coverage: TelemetryCoverageDto): Cell {
    const { prometheus } = project
    if (!prometheus) return missing(coverage, "prometheus", "Sem instrumentação")
    if (!prometheus.up) return { tone: "muted", label: "Desconhecida", detail: "O servidor de métricas não responde" }
    if (!prometheus.sdk) return { tone: "warning", label: "Só métricas próprias", detail: "Ainda não usa o SDK" }
    return prometheus.enabled ? { tone: "success", label: "SDK ligado" } : { tone: "muted", label: "SDK com a coleta desligada" }
}

export function collectionCells(project: TelemetryProjectDto, coverage: TelemetryCoverageDto): Cell[] {
    const { prometheus, umami } = project
    return [
        !prometheus
            ? missing(coverage, "prometheus", "Prometheus sem coleta")
            : prometheus.up
              ? { tone: "success", label: "Prometheus recebendo" }
              : { tone: "destructive", label: "Prometheus sem resposta" },
        !umami
            ? missing(coverage, "umami", "Umami sem coleta")
            : umami.pageviews + umami.events > 0
              ? { tone: "success", label: "Umami recebendo", detail: `${formatCount(umami.pageviews)} visitas e ${formatCount(umami.events)} eventos em ${coverage.days} dias` }
              : { tone: "warning", label: "Umami sem visitas", detail: `Nada recebido em ${coverage.days} dias` },
    ]
}

function Cells({ cells }: { cells: Cell[] }) {
    return (
        <TableCell>
            <div className="flex flex-col gap-1.5">
                {cells.map(({ tone, label, detail }, index) => (
                    <div key={index}>
                        <ToneBadge tone={tone}>{label}</ToneBadge>
                        {detail && <p className="mt-0.5 text-[11px] text-muted-foreground">{detail}</p>}
                    </div>
                ))}
            </div>
        </TableCell>
    )
}

function CoverageTable({ coverage }: { coverage: TelemetryCoverageDto }) {
    return (
        <section aria-label="Projetos" className={PANEL_CLASS}>
            <Table>
                <TableHeader>
                    <TableRow>
                        <TableHead>Projeto</TableHead>
                        <TableHead>Cadastro</TableHead>
                        <TableHead>Instrumentação</TableHead>
                        <TableHead>Coleta efetiva</TableHead>
                        <TableHead>Versão publicada</TableHead>
                    </TableRow>
                </TableHeader>
                <TableBody>
                    {coverage.projects.map((project) => (
                        <TableRow key={project.id}>
                            <TableCell className="font-medium">{project.name}</TableCell>
                            <Cells cells={registrationCells(project, coverage)} />
                            <Cells cells={[instrumentationCell(project, coverage)]} />
                            <Cells cells={collectionCells(project, coverage)} />
                            <TableCell className="whitespace-nowrap font-mono text-xs">{releaseText(project) ?? <span className="font-sans text-muted-foreground">Não identificada</span>}</TableCell>
                        </TableRow>
                    ))}
                </TableBody>
            </Table>
        </section>
    )
}

/** Cadastro, instrumentação e coleta efetiva de cada projeto, na última verificação. */
export function CoverageTab() {
    const query = useTelemetryCoverage()
    const verify = useVerifyTelemetry()
    const { data } = query
    return (
        <div className={TAB_CLASS}>
            <div className={TOOLBAR_CLASS}>
                <p className="text-sm text-muted-foreground">{data && (data.checkedAt ? `Última verificação em ${format(new Date(data.checkedAt), "dd/MM/yyyy 'às' HH:mm", { locale: ptBR })}` : "Os projetos ainda não foram verificados.")}</p>
                <RefreshButton label="Verificar agora" onClick={() => verify.mutate()} fetching={verify.isPending} />
            </div>
            {data?.sources.map(
                ({ id, state, message }) =>
                    message && (
                        <PanelMessage key={id} icon={TriangleAlert} tone={SOURCE_STATES[state].tone === "destructive" ? "destructive" : "warning"} title={`${SOURCE_LABELS[id]}: ${SOURCE_STATES[state].label}`} description={`${message} Os dados abaixo são da última leitura que deu certo.`} />
                    ),
            )}
            {query.isError && !data ? (
                <ErrorState title="Não foi possível carregar a cobertura" description={apiErrorMessage(query.error, "Tente novamente.")} onRetry={() => void query.refetch()} />
            ) : data ? (
                <CoverageTable coverage={data} />
            ) : (
                <TelemetrySkeleton rows={8} />
            )}
        </div>
    )
}
