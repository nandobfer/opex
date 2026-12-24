"use client"

import Link from "next/link"
import { ErrorState } from "@/components/feedback/ErrorState"
import { Markdown } from "@/components/ui/markdown"
import { OptionTabs } from "@/components/ui/option-tabs"
import { apiErrorMessage } from "@/lib/api"
import { EstimateBadge } from "@/features/tasks/components/EstimateBadge"
import { TaskPriorityMenu } from "@/features/tasks/components/TaskPriorityMenu"
import { TaskTagsBadge } from "@/features/tasks/components/TaskTagsBadge"
import { TASK_AGENTIC_FLOW_INHERIT_LABEL, TASK_AGENTIC_FLOW_LABELS, TASK_AGENTIC_FLOWS, type TaskAgenticFlow } from "@/features/tasks/constants"
import { useTaskDetail, useUpdateTask } from "@/features/tasks/hooks/useTasks"
import { epicGraphPath } from "../../../constants"
import type { GraphNodeDto } from "../../../graph/types"
import type { EpicSummaryDto } from "../../../types"
import { EpicCounters } from "../../EpicCounters"
import { EpicProgressBar } from "../../EpicProgressBar"
import { PanelField, PanelSkeleton } from "./PanelFields"

type FlowOption = TaskAgenticFlow | "inherit"
const FLOW_OPTIONS = [{ value: "inherit" as FlowOption, label: TASK_AGENTIC_FLOW_INHERIT_LABEL }, ...TASK_AGENTIC_FLOWS.map((value) => ({ value: value as FlowOption, label: TASK_AGENTIC_FLOW_LABELS[value] }))]

function TaskOverview({ taskId, executable }: { taskId: string; executable: boolean }) {
    const query = useTaskDetail(taskId)
    const update = useUpdateTask()
    if (query.isLoading) return <PanelSkeleton />
    const task = query.data
    if (!task) return <ErrorState title="Não foi possível carregar a tarefa" description={apiErrorMessage(query.error, "Tente novamente.")} onRetry={() => void query.refetch()} />
    const ref = { id: task.id, code: task.code }
    return (
        <dl className="space-y-4">
            {task.summary && <PanelField label="Resumo">{task.summary}</PanelField>}
            <PanelField label="Prioridade">
                <TaskPriorityMenu value={task.priority} pending={update.isPending} onChange={(priority) => update.mutate({ task: ref, body: { priority }, patch: { priority } })} />
            </PanelField>
            {executable && (
                <PanelField label="Fluxo da mesa">
                    <OptionTabs<FlowOption>
                        aria-label="Fluxo da mesa"
                        size="sm"
                        options={FLOW_OPTIONS}
                        value={task.agenticFlow ?? "inherit"}
                        disabled={update.isPending}
                        onChange={(value) => {
                            const agenticFlow = value === "inherit" ? null : value
                            update.mutate({ task: ref, body: { agenticFlow }, patch: { agenticFlow } })
                        }}
                    />
                </PanelField>
            )}
            {task.estimate && (
                <PanelField label="Estimativa">
                    <span className="flex flex-wrap gap-1.5">
                        <EstimateBadge estimate={task.estimate} />
                    </span>
                </PanelField>
            )}
            {task.tags.length > 0 && (
                <PanelField label="Tags">
                    <TaskTagsBadge tags={task.tags} max={task.tags.length} className="flex-wrap" />
                </PanelField>
            )}
            <PanelField label="Descrição">{task.description ? <Markdown>{task.description}</Markdown> : <span className="text-muted-foreground">Sem descrição.</span>}</PanelField>
        </dl>
    )
}

interface OverviewTabProps {
    node: GraphNodeDto
    epic: EpicSummaryDto
    /** Amostra: nada é lido do servidor. */
    readOnly: boolean
}

export function OverviewTab({ node, epic, readOnly }: OverviewTabProps) {
    return (
        <div className="space-y-4">
            {node.kind === "epic" && (
                <div className="space-y-2">
                    <EpicProgressBar progress={epic.progress} color={epic.color} />
                    <EpicCounters progress={epic.progress} />
                </div>
            )}
            {node.kind === "external" && (
                <p className="text-sm text-muted-foreground">
                    Não faz parte deste épico nem entra no progresso.
                    {node.epic && (
                        <>
                            {" "}
                            Pertence a{" "}
                            <Link href={epicGraphPath(node.epic, { task: node.task?.code })} className="font-medium text-primary hover:underline">
                                {node.epic.code} · {node.epic.title}
                            </Link>
                            .
                        </>
                    )}
                </p>
            )}
            {node.task && !readOnly ? (
                <TaskOverview key={node.task.id} taskId={node.task.id} executable={node.kind === "delivery"} />
            ) : (
                <p className="text-sm text-muted-foreground">{readOnly ? "Dados de demonstração." : node.issue ? "Issue do GitHub sem tarefa no Opex." : "Tarefa nova do rascunho: será criada quando você salvar a estrutura."}</p>
            )}
        </div>
    )
}
