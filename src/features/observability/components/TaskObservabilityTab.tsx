"use client"

import Link from "next/link"
import { Activity } from "lucide-react"
import { EmptyState } from "@/components/feedback/EmptyState"
import { ErrorState } from "@/components/feedback/ErrorState"
import { ItemNameLink } from "@/components/list/ItemNameLink"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { apiErrorMessage } from "@/lib/api"
import { DETAIL_PARAM, OBSERVABILITY_PATH, observabilityProjectPath } from "../constants"
import { formatMoment } from "../format"
import { useObservabilityRealtime, useTaskObservability } from "../hooks/useObservability"
import type { TaskObservabilityDto } from "../types"
import { AssociationList } from "./AssociationList"

function ProjectSection({ taskId, item }: { taskId: string; item: TaskObservabilityDto["projects"][number] }) {
    const { id, name, archived, confirmed, hypotheses, releases, state } = item
    const first = releases[0]
    return (
        <section className="space-y-2">
            <h3 className="text-sm font-semibold">
                {/* Sem vínculo confirmado, o filtro por tarefa não teria o que somar. */}
                <ItemNameLink href={observabilityProjectPath(id, confirmed.length > 0 ? { tarefas: taskId } : undefined)} className="block whitespace-normal break-words">{name}</ItemNameLink>
            </h3>
            <p className="text-xs text-muted-foreground">
                {first ? (
                    <>
                        No ar desde {formatMoment(first.startedAt || null)}, em <span className="font-mono">{releases.map(({ label }) => label).join(", ")}</span>.
                    </>
                ) : state === "ok" ? (
                    "A entrega ainda não está em nenhuma versão no ar."
                ) : (
                    "Ainda não foi possível conferir em qual versão a entrega entrou."
                )}
            </p>
            {confirmed.length + hypotheses.length > 0 ? (
                <AssociationList project={id} readOnly={archived} items={[...confirmed, ...hypotheses]} title={({ operation, label }) => <ItemNameLink href={observabilityProjectPath(id, { [DETAIL_PARAM]: operation })} className="block whitespace-normal break-words">{label}</ItemNameLink>} />
            ) : (
                <p className="text-sm text-muted-foreground">Nenhuma operação ligada a esta tarefa. {archived ? "O projeto está arquivado." : "Vincule pela aba Associações do projeto."}</p>
            )}
        </section>
    )
}

/** Aba Observabilidade da página da tarefa. Só a página do dono a monta: o portal usa as mesmas abas sem ela. */
export function TaskObservabilityTab({ taskId }: { taskId: string }) {
    const { data, isError, error, refetch } = useTaskObservability(taskId)
    useObservabilityRealtime()
    if (!data)
        return isError ? (
            <ErrorState title="Não foi possível carregar a observabilidade" description={apiErrorMessage(error, "Tente novamente.")} onRetry={() => void refetch()} />
        ) : (
            <div className="space-y-3" aria-label="Carregando a observabilidade">
                <Skeleton className="h-5 w-40" />
                <Skeleton className="h-4 w-72" />
                <Skeleton className="h-16 w-full" />
            </div>
        )
    if (data.projects.length === 0)
        return (
            <EmptyState icon={Activity} title="Nada medido para esta tarefa" description="As operações aparecem depois que a entrega entra no ar ou quando você vincula uma.">
                <Button asChild size="sm" variant="outline">
                    <Link href={OBSERVABILITY_PATH}>Abrir a observabilidade</Link>
                </Button>
            </EmptyState>
        )
    return (
        <div className="space-y-6">
            {data.projects.map((item) => (
                <ProjectSection key={item.id} taskId={taskId} item={item} />
            ))}
        </div>
    )
}
