"use client"

import { ErrorState } from "@/components/feedback/ErrorState"
import { apiErrorMessage } from "@/lib/api"
import { TaskLineCommentsProvider } from "@/features/tasks/components/detail/line-comments/LineCommentsContext"
import { CommentsSection, HistorySection } from "@/features/tasks/components/detail/TaskDetailSections"
import { useTaskDetail } from "@/features/tasks/hooks/useTasks"
import { PanelSkeleton } from "./PanelFields"

const noTab = () => undefined

/** Movimentações e comentários da tarefa; só carregam quando a aba abre. */
export function HistoryTab({ taskId }: { taskId: string }) {
    const query = useTaskDetail(taskId)
    if (query.isLoading) return <PanelSkeleton />
    if (!query.data) return <ErrorState title="Não foi possível carregar o histórico" description={apiErrorMessage(query.error, "Tente novamente.")} onRetry={() => void query.refetch()} />
    return (
        <TaskLineCommentsProvider task={query.data} onTab={noTab}>
            <div className="space-y-6">
                <section className="space-y-3">
                    <h3 className="text-xs font-semibold text-muted-foreground">Comentários</h3>
                    <CommentsSection task={query.data} />
                </section>
                <section className="space-y-3">
                    <h3 className="text-xs font-semibold text-muted-foreground">Movimentações</h3>
                    <HistorySection task={query.data} />
                </section>
            </div>
        </TaskLineCommentsProvider>
    )
}
