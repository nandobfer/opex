"use client"

import Link from "next/link"
import { Badge } from "@/components/ui/badge"
import { useWithReturn } from "@/features/observability/hooks/useWithReturn"
import { formatCount, formatMoment, formatRate } from "@/features/observability/format"
import { observabilityProjectPath } from "@/features/observability/constants"
import { taskPath } from "@/features/tasks/constants"
import { prognosticRunPath } from "../../constants"
import { formatLevel, formatWindow, METRIC_LABELS } from "../../format"
import type { FindingComparisonDto, LevelDto, MeasureComparisonDto } from "../../types"
import { ComparisonBadge, SeverityBadge } from "../badges"

/** Um achado corrigido, antes e depois. O texto fala em "depois da correção", nunca em causa. */
export function ComparisonArticle({ comparison, headingLevel: Heading = "h3" }: { comparison: FindingComparisonDto; headingLevel?: "h3" | "h4" }) {
    const { title, code, severity, corrections, window, releases, result, reason, measures, runId } = comparison
    const withReturn = useWithReturn()
    return (
        <article className="space-y-3">
            <header className="space-y-2">
                <Heading className="break-words font-semibold">{title}</Heading>
                <div className="flex flex-wrap gap-1.5">
                    <ComparisonBadge result={result} />
                    <Badge variant="outline">{code ?? "Épico"}</Badge>
                    <SeverityBadge severity={severity} />
                </div>
            </header>
            <p className="break-words text-sm">{reason}</p>
            <p className="break-words text-sm text-muted-foreground">
                Correção:{" "}
                {corrections.map(({ taskId, code: task, publishedAt }, index) => (
                    <span key={taskId}>
                        {index > 0 && ", "}
                        <Link href={withReturn(taskPath({ code: task }))} className="font-mono underline underline-offset-4">
                            {task}
                        </Link>{" "}
                        publicada em {formatMoment(publishedAt)}
                    </span>
                ))}
            </p>
            {measures.length > 0 && (
                <ul className="space-y-3">
                    {measures.map((measure) => (
                        <Measure key={`${measure.projectId}:${measure.operation}:${measure.metric}`} measure={measure} window={window} />
                    ))}
                </ul>
            )}
            <div className="space-y-1 text-xs text-muted-foreground">
                {window && <p>Medido depois da correção: {formatWindow(window)}, {formatCount(window.hours)} h no ar.</p>}
                {releases.length > 0 && <p className="break-words">Versões no ar nesse período: {releases.join(", ")}. Outras mudanças delas também podem ter influenciado.</p>}
            </div>
            <Link href={prognosticRunPath(runId, "achados")} className="inline-block text-sm underline underline-offset-4">
                Ver o achado original
            </Link>
        </article>
    )
}

function Measure({ measure: { projectId, operation, label, metric, before, problem, after, result, reason }, window }: { measure: MeasureComparisonDto; window: FindingComparisonDto["window"] }) {
    const withReturn = useWithReturn()
    const sides: [string, LevelDto | null][] = [
        ["Antes do problema", before],
        ["Com o problema", problem],
        ["Depois da correção", after],
    ]
    return (
        <li className="space-y-3 rounded-lg border p-3">
            <div className="flex flex-wrap items-center gap-2">
                <p className="min-w-0 break-words text-sm font-medium">
                    {label} · {METRIC_LABELS[metric]}
                </p>
                <ComparisonBadge result={result} />
            </div>
            <dl className="grid gap-3 sm:grid-cols-3">
                {sides.map(([name, level]) => (
                    <div key={name} className="min-w-0">
                        <dt className="text-xs text-muted-foreground">{name}</dt>
                        <dd className="text-sm">
                            <span className="font-mono font-semibold tabular-nums">{formatLevel(level, metric)}</span>
                            {level && (
                                <span className="block text-xs text-muted-foreground">
                                    {formatCount(level.count)} medições · cobertura {formatRate(level.coverage.ratio)}
                                    {level.hours !== null && ` · ${formatCount(level.hours)} h no ar`}
                                </span>
                            )}
                        </dd>
                    </div>
                ))}
            </dl>
            <p className="break-words text-xs text-muted-foreground">{reason}</p>
            {window && (
                <Link href={withReturn(observabilityProjectPath(projectId, { de: window.from, ate: window.to, operacoes: operation }))} className="inline-block text-xs underline underline-offset-4">
                    Ver na observabilidade
                </Link>
            )}
        </li>
    )
}
