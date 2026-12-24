"use client"

import Link from "next/link"
import { ExternalLink } from "lucide-react"
import { useWorkbenchByTask } from "@/features/agentic/hooks/useAgentic"
import { WorkbenchStageBadge } from "@/features/agentic/components/WorkbenchStageBadge"
import { STAGE_ROLE, workbenchPath, type WorkbenchStage } from "@/features/agentic/constants"
import { TASK_AGENTIC_FLOW_LABELS } from "@/features/tasks/constants"
import { formatDateTime } from "@/features/tasks/format"
import type { GraphNodeDto } from "../../../graph/types"
import { WorkbenchProgressBar, WorkbenchTime } from "../WorkbenchProgress"
import { PanelField } from "./PanelFields"

function OutsideLink({ href, children }: { href: string; children: string }) {
    return (
        <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 break-all font-medium text-primary hover:underline">
            {children} <ExternalLink className="h-3 w-3 shrink-0" aria-hidden />
        </a>
    )
}

/** O que só a mesa sabe: modelo em uso, fluxo, branch e horários. `stage`: a etapa mostrada no painel, para o modelo seguir com ela. */
function WorkbenchDetails({ taskId, stage }: { taskId: string; stage: WorkbenchStage }) {
    const workbench = useWorkbenchByTask(taskId).data
    if (!workbench) return null
    const role = STAGE_ROLE[stage]
    const model = role ? workbench.models?.[role] : null
    return (
        <>
            {model?.model && (
                <PanelField label="Modelo em uso">
                    <span className="font-mono text-xs">
                        {model.model}
                        {model.variant && ` · ${model.variant}`}
                    </span>
                </PanelField>
            )}
            <PanelField label="Fluxo">{TASK_AGENTIC_FLOW_LABELS[workbench.agenticFlow]}</PanelField>
            {workbench.branch && (
                <PanelField label="Branch">
                    <span className="break-all font-mono text-xs">{workbench.branch}</span>
                </PanelField>
            )}
            <PanelField label="Aberta em">{formatDateTime(workbench.startedAt)}</PanelField>
            {workbench.turnStartedAt && workbench.runState === "running" && <PanelField label="Executando desde">{formatDateTime(workbench.turnStartedAt)}</PanelField>}
        </>
    )
}

/** Mesa, fila, ambiente e PR da tarefa. */
export function DevelopmentTab({ node, readOnly }: { node: GraphNodeDto; readOnly: boolean }) {
    const { workbench, queue, pr, task } = node
    const proof = pr && pr.number !== workbench?.pr?.number ? pr : null
    if (!workbench && !queue && !proof) return <p className="text-sm text-muted-foreground">{node.kind === "epic" ? "A tarefa principal não abre mesa: o desenvolvimento acontece nas tarefas do épico." : "Esta tarefa ainda não tem mesa de trabalho."}</p>
    return (
        <dl className="space-y-4">
            {workbench && task && (
                <>
                    <PanelField label="Etapa">
                        <span className="flex flex-wrap items-center gap-2">
                            <WorkbenchStageBadge stage={workbench.stage} runState={workbench.runState} running={workbench.running} />
                            {!readOnly && (
                                <Link href={workbenchPath(task.id)} className="text-xs font-medium text-primary hover:underline">
                                    Abrir a mesa
                                </Link>
                            )}
                        </span>
                    </PanelField>
                    <PanelField label="Progresso">
                        <span className="flex items-center gap-3">
                            <WorkbenchProgressBar workbench={workbench} className="flex-1" />
                            <WorkbenchTime workbench={workbench} />
                        </span>
                    </PanelField>
                    {workbench.waitingFor && <PanelField label="Esperando por">{workbench.waitingFor}</PanelField>}
                    {workbench.error && (
                        <PanelField label="Erro">
                            <span className="whitespace-pre-wrap text-destructive">{workbench.error}</span>
                        </PanelField>
                    )}
                </>
            )}
            {queue && <PanelField label="Fila da central">{queue.position ? `Posição ${queue.position}` : queue.hold ? queue.hold.label : "Na fila, à espera dos pré-requisitos"}</PanelField>}
            {workbench?.previewUrl && (
                <PanelField label="Ambiente">
                    <OutsideLink href={workbench.previewUrl}>{workbench.previewUrl}</OutsideLink>
                </PanelField>
            )}
            {workbench?.pr && (
                <PanelField label="Pull Request">
                    <OutsideLink href={workbench.pr.url}>{`#${workbench.pr.number}`}</OutsideLink>
                </PanelField>
            )}
            {proof && (
                <PanelField label="Entregue por">
                    <OutsideLink href={proof.url}>{`${proof.repo}#${proof.number}`}</OutsideLink>
                </PanelField>
            )}
            {workbench && task && !readOnly && <WorkbenchDetails key={task.id} taskId={task.id} stage={workbench.stage} />}
        </dl>
    )
}
