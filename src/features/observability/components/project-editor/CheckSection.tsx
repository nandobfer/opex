"use client"

import type { ReactNode } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { Loader2, RotateCw, TriangleAlert } from "lucide-react"
import { FormSection } from "@/components/form-page/FormSection"
import { PanelMessage } from "@/components/metrics/PanelMessage"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { apiErrorMessage } from "@/lib/api"
import { cn } from "@/lib/utils"
import { formatCount, formatErrors, formatMs } from "../../format"
import type { ProjectChecks } from "../../hooks/useProjectChecks"
import { projectSectionAnchor } from "../../project-editor"
import type { MetricGroupOutput } from "../../project-schemas"
import type { OperationDto, ProjectCheckDto, SourceCheckDto } from "../../types"
import { SourceSignal } from "../SourceSignal"
import { RetryButton } from "./RetryButton"

const SAMPLE_SIZE = 8

function OperationSample({ operations }: { operations: OperationDto[] }) {
    if (operations.length === 0) return null
    return (
        <div className="overflow-x-auto pt-2">
            <table className="w-full text-xs">
                <thead>
                    <tr className="text-left text-muted-foreground">
                        <th className="py-1 pr-3 font-medium">Operação</th>
                        <th className="py-1 pr-3 text-right font-medium">Uso</th>
                        <th className="py-1 pr-3 text-right font-medium">Erros</th>
                        <th className="py-1 text-right font-medium">Média</th>
                    </tr>
                </thead>
                <tbody className="divide-y tabular-nums">
                    {operations.slice(0, SAMPLE_SIZE).map((item) => (
                        <tr key={item.operation}>
                            <td className="max-w-48 truncate py-1 pr-3" title={item.operation}>
                                {item.label}
                            </td>
                            <td className="py-1 pr-3 text-right">{formatCount(item.count)}</td>
                            <td className="whitespace-nowrap py-1 pr-3 text-right">{formatErrors(item)}</td>
                            <td className="whitespace-nowrap py-1 text-right">{formatMs(item.averageMs)}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
            {operations.length > SAMPLE_SIZE && <p className="pt-1 text-xs text-muted-foreground">E mais {operations.length - SAMPLE_SIZE}.</p>}
        </div>
    )
}

const groupName = (groups: readonly MetricGroupOutput[], index: unknown) => (typeof index === "number" ? (groups[index]?.total.metric ?? "Métrica") : "Métrica")

/** O que está errado ou falta classificar, com a métrica de cada item. */
function MetricFindings({ result, groups }: { result: NonNullable<ProjectCheckDto["prometheus"]>; groups: readonly MetricGroupOutput[] }) {
    const items = [
        ...result.issues.map(({ path, message }) => ({ metric: groupName(groups, path[1]), message, tone: "text-destructive" })),
        ...result.warnings.map(({ path, message }) => ({ metric: groupName(groups, path[1]), message, tone: "text-warning" })),
        ...result.unclassified.map(({ group, values }) => ({ metric: groupName(groups, group), message: `Sem significado: ${values.join(", ")}. Contam como erro não identificado.`, tone: "text-warning" })),
    ]
    if (items.length === 0) return null
    return (
        <ul className="space-y-1 pt-1 text-xs">
            {items.map(({ metric, message, tone }) => (
                <li key={`${metric}:${message}`} className={tone}>
                    <span className="break-all font-mono">{metric}</span>: {message}
                </li>
            ))}
        </ul>
    )
}

type Check = ProjectChecks["prometheus"]

/** Uma fonte: carregando, sem resposta ou com o que devolveu. Uma falha não esconde as outras. */
function SourceRow({ name, check, result, incomplete, children }: { name: string; check: Check; result: SourceCheckDto | null | undefined; incomplete: string; children?: ReactNode }) {
    if (result)
        return (
            <div className={cn("transition-opacity", !check.current && "opacity-60")} aria-busy={check.checking}>
                <SourceSignal name={name} signal={result}>
                    {children}
                    {result.state === "unavailable" && (
                        <div className="pt-1">
                            <RetryButton onClick={check.retry} disabled={check.checking} />
                        </div>
                    )}
                </SourceSignal>
            </div>
        )
    return (
        <div className="space-y-1">
            <dt className="text-muted-foreground">{name}</dt>
            <dd>
                {check.incomplete ? (
                    <span className="text-xs text-muted-foreground">{incomplete}</span>
                ) : check.error && !check.checking ? (
                    <PanelMessage icon={TriangleAlert} tone="warning" title="A conferência falhou" description={apiErrorMessage(check.error, "Tente novamente.")}>
                        <RetryButton onClick={check.retry} />
                    </PanelMessage>
                ) : (
                    <Skeleton className="h-8 w-full" aria-label={`Conferindo ${name}`} />
                )}
            </dd>
        </div>
    )
}

const INCOMPLETE = "Complete os campos marcados para conferir."

/** O que cada fonte devolve com as escolhas atuais, sem gravar nada. */
export function CheckSection({ checks, project, groups }: { checks: ProjectChecks; project: string; groups: readonly MetricGroupOutput[] }) {
    const { prometheus, umami, releases } = checks
    const all = [prometheus, umami, releases]
    const checking = project !== "" && all.some((check) => check.checking)
    const metrics = prometheus.data?.prometheus
    const visits = umami.data?.umami
    return (
        <FormSection
            id={projectSectionAnchor("conferencia")}
            title="Conferência"
            description="O que cada fonte devolveu nas últimas 24 horas. Nada é gravado aqui."
            actions={
                project && (
                    <Button type="button" variant="outline" size="sm" className="gap-1.5 bg-transparent" disabled={checking} onClick={() => all.filter(({ incomplete }) => !incomplete).forEach(({ retry }) => retry())}>
                        {checking ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <RotateCw className="h-3.5 w-3.5" aria-hidden />} {checking ? "Conferindo" : "Conferir de novo"}
                    </Button>
                )
            }
        >
            <AnimatePresence mode="wait" initial={false}>
                {project ? (
                    <motion.dl key="sources" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }} className="space-y-4 text-sm">
                        <SourceRow name="Métricas (Prometheus)" check={prometheus} result={metrics} incomplete={INCOMPLETE}>
                            {metrics && (
                                <>
                                    {prometheus.current && <MetricFindings result={metrics} groups={groups} />}
                                    <OperationSample operations={metrics.operations} />
                                </>
                            )}
                        </SourceRow>
                        <SourceRow name="Visitas (Umami)" check={umami} result={visits} incomplete={INCOMPLETE}>
                            {visits?.state === "ok" && (
                                <p className="text-xs tabular-nums">
                                    {formatCount(visits.pageviews)} {visits.pageviews === 1 ? "visita" : "visitas"}
                                    {visits.events.length > 0 && `. Eventos: ${visits.events.map(({ name, count }) => `${name} (${formatCount(count)})`).join(", ")}`}
                                </p>
                            )}
                        </SourceRow>
                        <SourceRow name="Versões" check={releases} result={releases.data?.versions} incomplete={INCOMPLETE} />
                        <SourceRow name="Entregas (GitHub)" check={releases} result={releases.data?.repository} incomplete={INCOMPLETE} />
                    </motion.dl>
                ) : (
                    <motion.p key="empty" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }} className="text-sm text-muted-foreground">
                        Escolha o alvo do Prometheus para conferir as fontes.
                    </motion.p>
                )}
            </AnimatePresence>
        </FormSection>
    )
}
