"use client"

import { useState } from "react"
import Link from "next/link"
import { Activity, Archive, CheckCircle2, Loader2, Palette, RefreshCw, RotateCcw, Workflow } from "lucide-react"
import { ActionsMenu } from "@/components/ui/actions-menu"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { ReasonButton } from "@/components/ui/reason-button"
import { Skeleton } from "@/components/ui/skeleton"
import { ErrorState } from "@/components/feedback/ErrorState"
import { apiErrorMessage } from "@/lib/api"
import type { BoardColumnView } from "@/features/tasks/board"
import { formatDateTime } from "@/features/tasks/format"
import type { TaskDto } from "@/features/tasks/types"
import { epicObservabilityPath } from "@/features/observability/epic-path"
import { epicGraphPath } from "../../constants"
import { useEpicDetail, useEpicMutations } from "../../hooks/useEpics"
import type { EpicDetailDto } from "../../types"
import { CloseEpicDialog, type CloseEpicMode } from "../dialogs/CloseEpicDialog"
import { EpicEditDialog } from "../dialogs/EpicEditDialog"
import { EpicCounters } from "../EpicCounters"
import { EpicProgressBar } from "../EpicProgressBar"
import { EpicSyncBadge } from "../EpicSyncBadge"
import { EpicAddChildren } from "./EpicAddChildren"
import { EpicChildrenList } from "./EpicChildrenList"
import { EpicDivergences } from "./EpicDivergences"

const STATUS_LABELS: Record<EpicDetailDto["status"], string> = { active: "Ativo", concluded: "Concluído", archived: "Arquivado" }

interface EpicPanelProps {
    epicId: string
    columns: readonly BoardColumnView[]
    tasks: readonly TaskDto[]
}

/** Painel do épico na página da tarefa principal: progresso, GitHub, índice das tarefas e ciclo de vida. */
export function EpicPanel({ epicId, columns, tasks }: EpicPanelProps) {
    const query = useEpicDetail(epicId)
    if (query.isLoading)
        return (
            <Card>
                <CardContent className="space-y-3 pt-4" aria-label="Carregando o épico">
                    <Skeleton className="h-9 w-full" />
                    <Skeleton className="h-2 w-full" />
                    <Skeleton className="h-9 w-full" />
                    <Skeleton className="h-14 w-full" />
                    <Skeleton className="h-14 w-full" />
                </CardContent>
            </Card>
        )
    if (!query.data)
        return (
            <Card>
                <CardContent className="pt-4">
                    <ErrorState title="Não foi possível carregar o épico" description={apiErrorMessage(query.error, "Tente novamente.")} onRetry={() => void query.refetch()} />
                </CardContent>
            </Card>
        )
    return <EpicPanelContent epic={query.data} columns={columns} tasks={tasks} />
}

function EpicPanelContent({ epic, columns, tasks }: { epic: EpicDetailDto; columns: readonly BoardColumnView[]; tasks: readonly TaskDto[] }) {
    const { update, conclude, archive, reopen, reconcile, sync, importIssues } = useEpicMutations(epic.id)
    const [editing, setEditing] = useState(false)
    const [closing, setClosing] = useState<CloseEpicMode | null>(null)
    const { progress, status } = epic
    const active = status === "active"
    const remaining = tasks.filter((task) => task.columnId === epic.columnKey && task.id !== epic.id).length
    const waiting = !progress.total ? "O épico ainda não tem tarefas" : !progress.complete ? "Ainda há tarefas do épico em aberto" : null

    return (
        <Card style={{ borderTopColor: epic.color }} className="border-t-4">
            <CardContent className="space-y-4 pt-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <h2 className="text-sm font-semibold text-foreground">Épico · {STATUS_LABELS[status]}</h2>
                        <EpicSyncBadge state={epic.sync} error={epic.checkError} />
                        {epic.checkedAt && <span>Conferido em {formatDateTime(epic.checkedAt)}</span>}
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                        <Button asChild variant="outline" size="sm">
                            <Link href={epicGraphPath(epic)}>
                                <Workflow aria-hidden /> Ver grafo
                            </Link>
                        </Button>
                        <Button asChild variant="outline" size="sm">
                            <Link href={epicObservabilityPath(epic)}>
                                <Activity aria-hidden /> Observabilidade
                            </Link>
                        </Button>
                        <Button type="button" variant="outline" size="sm" onClick={() => sync.mutate()} disabled={sync.isPending}>
                            {sync.isPending ? <Loader2 className="animate-spin" aria-hidden /> : <RefreshCw aria-hidden />} {epic.sync === "error" ? "Tentar novamente" : "Sincronizar"}
                        </Button>
                        {active ? (
                            <ReasonButton size="sm" disabledReason={waiting} disabled={conclude.isPending} onClick={() => setClosing("conclude")}>
                                <CheckCircle2 aria-hidden /> Concluir épico
                            </ReasonButton>
                        ) : (
                            <Button type="button" size="sm" onClick={() => reopen.mutate()} disabled={reopen.isPending}>
                                {reopen.isPending ? <Loader2 className="animate-spin" aria-hidden /> : <RotateCcw aria-hidden />} Reabrir épico
                            </Button>
                        )}
                        <ActionsMenu
                            label={`Mais ações do épico ${epic.code}`}
                            triggerVariant="outline"
                            actions={[
                                { key: "edit", label: "Nome, cor e ícone", icon: Palette, onSelect: () => setEditing(true) },
                                ...(status === "archived" ? [] : [{ key: "archive", label: "Arquivar épico", icon: Archive, onSelect: () => setClosing("archive"), group: true }]),
                            ]}
                        />
                    </div>
                </div>

                {progress.total > 0 && <EpicProgressBar progress={progress} color={epic.color} />}
                <EpicCounters progress={progress} />
                {progress.delivered < progress.concluded && (
                    <p className="text-xs text-muted-foreground">
                        {progress.delivered} de {progress.concluded} concluídas com merge comprovado.
                    </p>
                )}
                {epic.checkError && <p className="text-xs text-destructive">Não foi possível comparar com o GitHub: {epic.checkError}</p>}
                <EpicDivergences divergences={epic.divergences} pending={reconcile.isPending} onReconcile={(input) => reconcile.mutate(input)} />
                {active && <EpicAddChildren epic={epic} tasks={tasks} importing={importIssues.isPending} onImport={(issue) => importIssues.mutate({ issues: [issue] })} />}
                <EpicChildrenList epic={epic} columns={columns} />
            </CardContent>

            <EpicEditDialog
                epic={epic}
                open={editing}
                submitting={update.isPending}
                onClose={() => setEditing(false)}
                onSubmit={async (values) => {
                    try {
                        await update.mutateAsync(values)
                        setEditing(false)
                    } catch {
                        // Toast já mostrado; o diálogo fica aberto.
                    }
                }}
            />
            <CloseEpicDialog
                epic={epic}
                mode={closing}
                columns={columns}
                remaining={remaining}
                pending={conclude.isPending || archive.isPending}
                onClose={() => setClosing(null)}
                onConfirm={(mode, input) => (mode === "conclude" ? conclude : archive).mutate(input, { onSuccess: () => setClosing(null) })}
            />
        </Card>
    )
}
