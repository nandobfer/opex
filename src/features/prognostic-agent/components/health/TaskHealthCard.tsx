"use client"

import Link from "next/link"
import { ErrorState } from "@/components/feedback/ErrorState"
import { Card, CardContent } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { epicGraphPath } from "@/features/epics/constants"
import { useTaskDetail } from "@/features/tasks/hooks/useTasks"
import { formatMoment } from "@/features/observability/format"
import { apiErrorMessage } from "@/lib/api"
import { useDeliveryHealth, usePrognosticRealtime } from "../../hooks/usePrognostic"
import { HealthBadge } from "../badges"

const LINK = "text-primary underline-offset-4 hover:underline"

/** Saúde da entrega na página da tarefa (só no app do dono). Os detalhes ficam no painel do grafo. */
export function TaskHealthCard({ epicId, taskId, code }: { epicId: string; taskId: string; code: string }) {
    usePrognosticRealtime()
    const query = useDeliveryHealth(epicId, taskId)
    const epic = useTaskDetail(epicId).data
    const { data } = query
    return (
        <Card>
            <CardContent className="space-y-3 pt-4 text-sm">
                <h2 className="text-sm font-semibold">Saúde em produção</h2>
                {data ? (
                    <>
                        {data.health && <HealthBadge state={data.health.state} />}
                        <p className="break-words">{data.health?.reason ?? "Esta tarefa não entra na avaliação do épico."}</p>
                        {data.health?.result && (
                            <p className="text-xs text-muted-foreground">
                                Último resultado em {formatMoment(data.health.result.at)} · {data.findings.length} {data.findings.length === 1 ? "achado" : "achados"}
                            </p>
                        )}
                        {epic && (
                            <Link href={epicGraphPath(epic, { task: code, tab: "saude" })} className={LINK}>
                                Ver detalhes no grafo
                            </Link>
                        )}
                    </>
                ) : query.isError ? (
                    <ErrorState title="Não foi possível carregar" description={apiErrorMessage(query.error, "Tente novamente.")} onRetry={() => void query.refetch()} />
                ) : (
                    <div role="status" aria-label="Carregando a saúde" className="space-y-3">
                        <Skeleton className="h-6 w-28" />
                        <Skeleton className="h-10 w-full" />
                        <Skeleton className="h-4 w-32" />
                    </div>
                )}
            </CardContent>
        </Card>
    )
}
