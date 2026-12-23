"use client"

import { ExternalLink, Lock, CheckCircle2, ShieldCheck, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ItemNameLink } from "@/components/list/ItemNameLink"
import { taskPath } from "@/features/tasks/constants"
import type { DependencyWithSyncDto } from "../../types"
import { EpicSyncBadge } from "../EpicSyncBadge"

interface DependencyRowProps {
    dependency: DependencyWithSyncDto
    /** O início da tarefa depende desta entrega (só filha de épico). */
    enforced: boolean
    pending: boolean
    onRemove: () => void
    onException: () => void
    onUndoException: () => void
}

/** Um pré-requisito: quem é, se já foi entregue e o que falta. */
export function DependencyRow({ dependency, enforced, pending, onRemove, onException, onUndoException }: DependencyRowProps) {
    const { task, issue, satisfied, exception, pr, message, sync, syncError, label } = dependency
    const Icon = exception ? ShieldCheck : satisfied ? CheckCircle2 : Lock
    const title = task?.title ?? issue?.title ?? "Pré-requisito excluído"
    return (
        <div className="space-y-1 rounded-md border bg-muted/30 p-2 text-xs">
            <div className="flex items-start gap-2">
                <Icon className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${satisfied ? "text-success" : "text-warning"}`} aria-hidden />
                <div className="min-w-0 flex-1">
                    <span className="block font-mono font-semibold text-primary">{label}</span>
                    {task ? (
                        <ItemNameLink href={taskPath(task)} className="block">
                            {title}
                        </ItemNameLink>
                    ) : issue ? (
                        <a href={issue.url} target="_blank" rel="noreferrer" className="flex min-w-0 items-center gap-1 rounded-sm hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                            <span className="truncate font-medium">{title}</span>
                            <ExternalLink className="h-3 w-3 shrink-0" aria-hidden />
                        </a>
                    ) : (
                        <span className="text-muted-foreground">{title}</span>
                    )}
                </div>
                <button type="button" onClick={onRemove} disabled={pending} aria-label={`Remover dependência ${label}`} className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">
                    <X className="h-3.5 w-3.5" aria-hidden />
                </button>
            </div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pl-[22px] text-muted-foreground">
                {exception ? <span>Liberada com exceção: {exception.reason}</span> : satisfied ? <span className="text-success">Entregue</span> : <span>{message}</span>}
                {pr && (
                    <a href={pr.url} target="_blank" rel="noreferrer" className="rounded-sm font-mono text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                        PR #{pr.number} → {pr.baseRef}
                    </a>
                )}
                {sync !== "synced" && sync !== "none" && <EpicSyncBadge state={sync} error={syncError} />}
            </div>
            {enforced && (exception || !satisfied) && (
                <div className="pl-[22px]">
                    <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" disabled={pending} onClick={exception ? onUndoException : onException}>
                        {exception ? "Desfazer exceção" : "Liberar com exceção"}
                    </Button>
                </div>
            )}
        </div>
    )
}
