"use client"

import { useEffect, useRef } from "react"
import Link from "next/link"
import { useQueryClient } from "@tanstack/react-query"
import { Loader2, RotateCw } from "lucide-react"
import { ErrorState } from "@/components/feedback/ErrorState"
import { Button } from "@/components/ui/button"
import { DialogFooter } from "@/components/ui/dialog"
import { Progress } from "@/components/ui/progress"
import { Skeleton } from "@/components/ui/skeleton"
import { OperationItems } from "@/features/epics/components/wizard/OperationProgress"
import { EPICS_QUERY_KEY } from "@/features/epics/constants"
import { useEpicOperation, useEpicOperationMutations } from "@/features/epics/hooks/useEpicOperation"
import { taskPathOrId } from "@/features/tasks/constants"
import { apiErrorMessage } from "@/lib/api"
import { refreshProposals } from "../../hooks/usePrognostic"

const TITLES = { running: "Criando as tarefas", done: "Tarefas criadas", failed: "Faltou concluir uma parte" } as const

/** Andamento da aprovação. A falha no meio continua de onde parou, sem repetir tarefa nem issue. */
export function ApprovalProgress({ operationKey, onClose }: { operationKey: string; onClose: () => void }) {
    const queryClient = useQueryClient()
    const { data, isError, error, refetch } = useEpicOperation(operationKey)
    const { resume } = useEpicOperationMutations()
    const running = data?.running ?? true
    const refreshed = useRef(false)
    useEffect(() => {
        if (running) {
            refreshed.current = false
            return
        }
        if (refreshed.current) return
        refreshed.current = true
        // Vale também sem o Pusher: o grafo e o relatório trocam a proposta pela tarefa.
        refreshProposals(queryClient)
        void queryClient.invalidateQueries({ queryKey: [EPICS_QUERY_KEY] })
    }, [running, queryClient])

    if (!data)
        return isError ? (
            <ErrorState title="Não foi possível acompanhar a criação" description={apiErrorMessage(error)} onRetry={() => void refetch()} />
        ) : (
            <div role="status" aria-label="Carregando o andamento" className="space-y-3">
                <Skeleton className="h-6 w-48" />
                <Skeleton className="h-2 w-full" />
                <Skeleton className="h-10 w-full" />
            </div>
        )
    const state = data.running ? "running" : data.status
    const done = data.items.filter(({ status }) => status === "done").length
    return (
        <div className="space-y-4">
            <div className="space-y-2" aria-live="polite">
                <h3 className="text-sm font-semibold">{TITLES[state]}</h3>
                <p className="text-sm text-muted-foreground">
                    {state === "running" ? "Pode fechar: a criação continua." : state === "done" ? "Cada tarefa aguarda a sua liberação. Nada começou." : "O que já foi criado está guardado. Tente de novo para concluir o restante."}
                </p>
                <Progress value={data.items.length ? (done / data.items.length) * 100 : 0} aria-label="Andamento da criação" />
                {data.error && state === "failed" && <p className="break-words text-sm text-destructive">{data.error}</p>}
            </div>
            <OperationItems
                items={data.items}
                action={({ status, taskId, label }) =>
                    status === "done" &&
                    taskId && (
                        <Link href={taskPathOrId(null, taskId)} className="shrink-0 text-xs font-medium text-primary hover:underline" aria-label={`Abrir a tarefa: ${label}`}>
                            Abrir tarefa
                        </Link>
                    )
                }
            />
            <DialogFooter>
                <Button type="button" variant={state === "failed" ? "outline" : "default"} onClick={onClose}>
                    Fechar
                </Button>
                {state === "failed" && (
                    <Button type="button" disabled={resume.isPending} onClick={() => resume.mutate(operationKey)}>
                        {resume.isPending ? <Loader2 className="animate-spin" aria-hidden /> : <RotateCw aria-hidden />} Tentar novamente
                    </Button>
                )}
            </DialogFooter>
        </div>
    )
}
