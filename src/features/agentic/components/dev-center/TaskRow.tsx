"use client"

import Link from "next/link"
import { TriangleAlert } from "lucide-react"
import { Skeleton } from "@/components/ui/skeleton"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import { columnDotStyle, type BoardColumnView } from "@/features/tasks/board"
import type { TaskDto } from "@/features/tasks/types"
import { TaskBlockedBadge } from "@/features/epics/components/TaskBlockedBadge"
import type { TaskBlockDto } from "@/features/epics/types"
import { workbenchPath } from "../../constants"
import { productColorProps, taskProductLabel } from "../../dev-center-product"
import { workbenchUserWaitReason } from "../../logic"
import type { CentralDto, QueueItemDto, WorkbenchSummaryDto } from "../../types"
import { HoldBadge } from "../HoldBadge"
import { QueueBadge } from "../QueueBadge"
import { ForksOpenBadge } from "../workbench/ForkStatusBadge"
import { WorkbenchStageBadge } from "../WorkbenchStageBadge"
import { WorkbenchWaitingBadge } from "../WorkbenchWaitingBadge"

interface TaskRowProps {
    task: TaskDto
    column: BoardColumnView | undefined
    /** Central do projeto da tarefa (cor e repositório da linha do projeto). */
    central: CentralDto | undefined
    workbench: WorkbenchSummaryDto | undefined
    queueItem: QueueItemDto | undefined
    /** Pré-requisitos pendentes da filha de épico (OPE-272). */
    blocks?: readonly TaskBlockDto[]
    active: boolean
    /**
     * Celular (`< lg`, OPE-166): no toque não há dica, então o motivo da espera vira texto abaixo do código e
     * o nome da coluna entra na linha do projeto.
     */
    compact?: boolean
}

/** Classes do card da lista (o skeleton usa as mesmas para ter a mesma altura). */
const ROW_CLASS = "flex flex-col gap-1 rounded-md px-2.5 py-1.5"

/** Bullet da coluna do quadro com a dica (tooltip) do nome da coluna. */
function ColumnDot({ column }: { column: BoardColumnView }) {
    return (
        <TooltipProvider>
            <Tooltip>
                <TooltipTrigger asChild>
                    <span className="h-2 w-2 shrink-0 rounded-full" style={columnDotStyle(column)} aria-label={column.label} data-testid="task-column-dot" />
                </TooltipTrigger>
                <TooltipContent>{column.label}</TooltipContent>
            </Tooltip>
        </TooltipProvider>
    )
}

/**
 * Card de uma tarefa na lista da Central de desenvolvimento: bullet da coluna (dica com o nome),
 * código e selos da mesa; abaixo, o repositório na cor da central, o título e o resumo.
 */
export function TaskRow({ task, column, central, workbench, queueItem, blocks = [], active, compact = false }: TaskRowProps) {
    // Warning quando a mesa está parada aguardando o usuário (build_queued, espera por vaga e done não contam).
    const waitingFor = workbench
        ? workbenchUserWaitReason({ stage: workbench.stage, runState: workbench.runState, pendingPermissions: workbench.pendingPermissions, pendingForms: workbench.pendingForms, waitingSlot: Boolean(workbench.slotQueue), sentinelPending: workbench.sentinelPending })
        : null
    const product = taskProductLabel(task, central)
    const productColor = productColorProps(central?.config?.color)
    const columnLabel = compact ? (column?.label ?? null) : null
    return (
        <Link
            href={workbenchPath(task.id)}
            aria-current={active ? "page" : undefined}
            className={cn(ROW_CLASS, "transition-colors", active ? "bg-primary/15" : "hover:bg-muted/50")}
        >
            <span className="flex items-center gap-2">
                {column && <ColumnDot column={column} />}
                <span className="min-w-0 flex-1 truncate font-mono text-[11px] font-semibold text-primary">{task.code}</span>
                {waitingFor && <WorkbenchWaitingBadge reason={waitingFor} />}
                {workbench?.forksDonePrompt && <ForksOpenBadge />}
                {workbench ? (
                    workbench.slotQueue?.position ? (
                        <QueueBadge position={workbench.slotQueue.position} label="Aguardando vaga" title="Aguardando vaga no limite de mesas da central" />
                    ) : workbench.stage === "build_queued" && workbench.buildQueuePosition ? (
                        <QueueBadge position={workbench.buildQueuePosition} label="Na fila do build" title="Aguardando a vez do build" />
                    ) : (
                        <WorkbenchStageBadge stage={workbench.stage} runState={workbench.runState} running={workbench.runState === "running" && waitingFor === null} />
                    )
                ) : (
                    queueItem?.position && <QueueBadge position={queueItem.position} />
                )}
                {!workbench && queueItem?.hold && <HoldBadge hold={queueItem.hold} />}
                {!workbench && blocks.length > 0 && <TaskBlockedBadge blocks={blocks} />}
            </span>
            {compact && waitingFor && (
                <span className="flex min-w-0 items-center gap-1 text-[11px] text-warning" data-testid="task-waiting-reason">
                    <TriangleAlert className="h-3 w-3 shrink-0" aria-hidden />
                    <span className="truncate">{waitingFor}</span>
                </span>
            )}
            {compact && !workbench && blocks.length > 0 && (
                <span className="truncate text-[11px] text-warning" data-testid="task-blocked-reason">
                    Bloqueada por {blocks.map((block) => block.label).join(", ")}
                </span>
            )}
            {columnLabel ? (
                <span className="flex min-w-0 items-center gap-1 text-[11px]">
                    {product && (
                        <span data-testid="task-product" className={cn("truncate font-bold", productColor.className)} style={productColor.style}>
                            {product}
                        </span>
                    )}
                    <span className="shrink-0 text-muted-foreground" data-testid="task-column-label">
                        {product ? `· ${columnLabel}` : columnLabel}
                    </span>
                </span>
            ) : (
                product && (
                    <span data-testid="task-product" className={cn("truncate text-[11px] font-bold", productColor.className)} style={productColor.style}>
                        {product}
                    </span>
                )
            )}
            <span className="truncate text-sm">{task.title}</span>
            {task.summary && (
                <span className="line-clamp-2 text-[11px] leading-snug text-muted-foreground" title={task.summary}>
                    {task.summary}
                </span>
            )}
        </Link>
    )
}

/** Carregamento no formato do `TaskRow`: bullet + código, (no celular, o motivo da espera), linha do projeto, título e resumo. */
export function TaskRowSkeleton({ compact = false }: { compact?: boolean }) {
    return (
        <div className={ROW_CLASS} data-testid="task-row-skeleton">
            <span className="flex h-4 items-center gap-2">
                <Skeleton className="h-2 w-2 rounded-full" />
                <Skeleton className="h-3 w-16" />
                <Skeleton className="ml-auto h-4 w-14" />
            </span>
            {compact && <Skeleton className="h-3 w-40" />}
            <Skeleton className="h-3 w-28" />
            <Skeleton className="h-4 w-4/5" />
            <Skeleton className="h-3 w-2/3" />
        </div>
    )
}
