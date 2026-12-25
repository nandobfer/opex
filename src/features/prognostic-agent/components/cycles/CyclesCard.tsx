"use client"

import Link from "next/link"
import { ErrorState } from "@/components/feedback/ErrorState"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Disclosure } from "@/components/ui/disclosure"
import { Skeleton } from "@/components/ui/skeleton"
import { apiErrorMessage } from "@/lib/api"
import { formatDay, formatElapsed, formatRunCost, formatWindow } from "../../format"
import { taskPath } from "@/features/tasks/constants"
import { prognosticRunPath, RUN_TRIGGER_LABELS } from "../../constants"
import { useCycles } from "../../hooks/useMonitor"
import type { CycleDto } from "../../types"
import { InfoList } from "../InfoList"
import { ComparisonArticle } from "./ComparisonArticle"

/** Ciclos de evolução do épico, do mais novo para o mais antigo. */
export function CyclesCard({ epicId }: { epicId: string }) {
    const query = useCycles(epicId)
    return (
        <Card>
            <CardHeader>
                <CardTitle className="text-base">Ciclos de evolução</CardTitle>
                <CardDescription>Cada análise concluída abre um ciclo com as tarefas aprovadas dela. Ele se encerra quando uma análise mede as correções publicadas.</CardDescription>
            </CardHeader>
            <CardContent>
                {query.data ? (
                    query.data.length === 0 ? (
                        <p className="text-sm text-muted-foreground">Nenhuma análise concluída ainda.</p>
                    ) : (
                        <ol className="divide-y">
                            {[...query.data].reverse().map((cycle) => (
                                <Cycle key={cycle.runId} cycle={cycle} />
                            ))}
                        </ol>
                    )
                ) : query.isError ? (
                    <ErrorState title="Não foi possível carregar os ciclos" description={apiErrorMessage(query.error, "Tente novamente.")} onRetry={() => void query.refetch()} />
                ) : (
                    <Skeleton className="h-28 w-full" aria-label="Carregando os ciclos" />
                )}
            </CardContent>
        </Card>
    )
}

function Cycle({ cycle: { number, runId, trigger, window, findings, tasks, openProposals, endedAt, comparisons, durationMs, cost } }: { cycle: CycleDto }) {
    const delivered = tasks.filter((task) => task.delivered).length
    return (
        <li className="space-y-3 py-4 first:pt-0 last:pb-0">
            <div className="flex flex-wrap items-center gap-2">
                <Link href={prognosticRunPath(runId)} className="font-semibold hover:underline">
                    Ciclo {number}
                </Link>
                <Badge variant="outline">{endedAt ? `Encerrado em ${formatDay(endedAt)}` : "Aberto"}</Badge>
                <span className="text-xs text-muted-foreground">{RUN_TRIGGER_LABELS[trigger]}</span>
            </div>
            <InfoList
                items={[
                    { label: "Período analisado", value: formatWindow(window) },
                    { label: "Achados", value: findings },
                    { label: "Tarefas entregues", value: `${delivered} de ${tasks.length}${openProposals ? ` · ${openProposals} ${openProposals === 1 ? "proposta em aberto" : "propostas em aberto"}` : ""}` },
                    { label: "Análise", value: `${formatRunCost(cost)}${durationMs === null ? "" : ` · ${formatElapsed(durationMs)}`}` },
                ]}
            />
            {tasks.length > 0 && (
                <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                    {tasks.map((task) => (
                        <li key={task.id} className="min-w-0 break-words">
                            <Link href={taskPath(task)} className="hover:underline">
                                <span className="font-mono text-xs text-primary">{task.code}</span> {task.title}
                            </Link>
                            <span className="text-xs text-muted-foreground"> · {task.cancelled ? "cancelada" : task.delivered ? "entregue" : "pendente"}</span>
                        </li>
                    ))}
                </ul>
            )}
            {comparisons.length > 0 && (
                <Disclosure label={`Ver o resultado das correções (${comparisons.length})`} openLabel="Ocultar o resultado das correções">
                    <ul className="space-y-4">
                        {comparisons.map((comparison) => (
                            <li key={comparison.key} className="rounded-lg border p-3">
                                <ComparisonArticle comparison={comparison} headingLevel="h4" />
                            </li>
                        ))}
                    </ul>
                </Disclosure>
            )}
        </li>
    )
}
