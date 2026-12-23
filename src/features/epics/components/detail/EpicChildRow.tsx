"use client"

import type { ReactNode } from "react"
import Link from "next/link"
import { Check, GitPullRequest, Lock, LockOpen, Unlink } from "lucide-react"
import { ItemNameLink } from "@/components/list/ItemNameLink"
import { workbenchPath, workbenchStageLabel } from "@/features/agentic/constants"
import type { WorkbenchStage } from "@/features/agentic/constants"
import type { BoardColumnView } from "@/features/tasks/board"
import { ColumnBadge } from "@/features/tasks/components/TaskBadges"
import { taskPath } from "@/features/tasks/constants"
import { cn } from "@/lib/utils"
import type { EpicChildDto } from "../../types"
import { EpicSyncBadge } from "../EpicSyncBadge"

const chip = "inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium leading-none"

function Situation({ child }: { child: EpicChildDto }) {
    if (!child.counted) return <span className={cn(chip, "bg-muted text-muted-foreground")}>{child.cancelled ? "Cancelada" : "Arquivada"}</span>
    if (child.concluded) return <span className={cn(chip, "border-success/40 bg-success/10 text-success")}><Check className="h-3 w-3" aria-hidden /> Concluída</span>
    if (child.blocked)
        return (
            <span className={cn(chip, "border-warning/40 bg-warning/10 text-warning")} title={child.blockers.map((item) => `${item.label}: ${item.message}`).join("\n")}>
                <Lock className="h-3 w-3" aria-hidden /> Bloqueada por {child.blockers.map((item) => item.label).join(", ")}
            </span>
        )
    if (!child.workbench) return <span className={cn(chip, "border-success/40 bg-success/10 text-success")}><LockOpen className="h-3 w-3" aria-hidden /> Disponível</span>
    return null
}

/** Uma tarefa no índice do épico: coluna, etapa da mesa, bloqueio, PR e vínculo com o GitHub. */
export function EpicChildRow({ child, column, handle, onUnlink }: { child: EpicChildDto; column: BoardColumnView | undefined; handle: ReactNode; onUnlink: () => void }) {
    const { task, workbench, pr } = child
    return (
        <div className={cn("flex items-start gap-2 rounded-md border bg-card px-2 py-2 text-sm", !child.counted && "opacity-60")}>
            <span className="pt-0.5">{handle}</span>
            <div className="min-w-0 flex-1 space-y-1">
                <div className="flex min-w-0 items-baseline gap-2">
                    <span className="shrink-0 font-mono text-xs font-semibold text-primary">{task.code}</span>
                    <ItemNameLink href={taskPath(task)}>{task.title}</ItemNameLink>
                </div>
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground">
                    {column && <ColumnBadge column={column} />}
                    <Situation child={child} />
                    {workbench && !child.concluded && (
                        <Link href={workbenchPath(task.id)} className="rounded-sm text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                            {workbenchStageLabel(workbench.stage as WorkbenchStage)}
                        </Link>
                    )}
                    {pr && (
                        <a href={pr.url} target="_blank" rel="noreferrer" title={child.delivered ? `Mergeado em ${pr.baseRef}` : `Destino: ${pr.baseRef}`} className={cn("inline-flex items-center gap-1 rounded-sm font-mono hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", child.delivered && "text-success")}>
                            <GitPullRequest className="h-3 w-3" aria-hidden /> #{pr.number}
                        </a>
                    )}
                    {child.concluded && !child.delivered && <span>Sem merge comprovado</span>}
                    {child.reopenedAfterDelivery && <span className="text-warning">Reaberta depois da entrega</span>}
                    {child.sync !== "synced" && child.sync !== "none" && <EpicSyncBadge state={child.sync} error={child.syncError} />}
                </div>
            </div>
            <button type="button" onClick={onUnlink} aria-label={`Desvincular ${task.code} do épico`} title="Desvincular do épico" className="shrink-0 rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <Unlink className="h-3.5 w-3.5" aria-hidden />
            </button>
        </div>
    )
}
