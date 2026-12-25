"use client"

import { useCallback, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { AnimatePresence, motion, useReducedMotion } from "framer-motion"
import { ArrowLeft, FileSearch, Pencil, RefreshCw, Target, Trash2 } from "lucide-react"
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { IssueIconButton } from "@/features/github/components/shared"
import { Card, CardContent } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { EmptyState } from "@/components/feedback/EmptyState"
import { ErrorState } from "@/components/feedback/ErrorState"
import { apiErrorCode, apiErrorMessage } from "@/lib/api"
import { cn } from "@/lib/utils"
import { TASKS_PATH } from "../../constants"
import { useTaskBoard } from "../../hooks/useTaskBoard"
import { useDeleteTask, useTaskDetail, useTaskList, useTaskOptions, useTasksRealtime, useUpdateTask } from "../../hooks/useTasks"
import { useTaskMoveFlow } from "../../hooks/useTaskMoveFlow"
import { EpicPanel } from "@/features/epics/components/detail/EpicPanel"
import { TaskDependenciesCard } from "@/features/epics/components/detail/TaskDependenciesCard"
import { epicConvertPath } from "@/features/epics/constants"
import { useTaskDependencies } from "@/features/epics/hooks/useTaskDependencies"
import { ReturnLink } from "@/features/observability/components/ReturnLink"
import { TaskObservabilityTab } from "@/features/observability/components/TaskObservabilityTab"
import { TaskHealthCard } from "@/features/prognostic-agent/components/health/TaskHealthCard"
import { TimerIndicator } from "@/features/time/components/TimerIndicator"
import { TaskSummaryButton } from "@/features/ai/components/task-summary/TaskSummaryButton"
import { RefineTaskButton } from "@/features/refinement/components/RefineTaskButton"
import { RefinementPanel } from "@/features/refinement/components/RefinementPanel"
import { WorkbenchButton } from "@/features/agentic/components/WorkbenchButton"
import { ArchivedBadge, IssueNoticeBadge, TaskTypeBadge } from "../TaskBadges"
import { TaskColumnMenu } from "../TaskColumnMenu"
import { TaskTagsBadge } from "../TaskTagsBadge"
import { TaskAttachmentsTab } from "../../attachments/components/TaskAttachmentsTab"
import { useOwnerAttachmentClient, useTaskDescriptionUploads } from "../../attachments/hooks"
import { TaskDetailSidebar } from "./TaskDetailSidebar"
import { TaskEditForm } from "./TaskEditForm"
import { TaskSummaryCard } from "./TaskSummaryCard"
import { TaskDetailTabs, type TaskDetailTabId } from "./TaskDetailTabs"
import { TASK_DETAIL_GRID } from "./task-detail-layout"
import { TaskLineCommentsProvider } from "./line-comments/LineCommentsContext"

/** Página da tarefa (`/tarefas/[código]`; a rota resolve o código e entrega o id). */
export function TaskDetailPage({ id }: { id: string }) {
    const reduceMotion = useReducedMotion()
    const router = useRouter()
    const query = useTaskDetail(id)
    useTasksRealtime()
    const board = useTaskBoard(!query.isError)
    const flow = useTaskMoveFlow(board.columns)
    const options = useTaskOptions(!query.isError)
    const update = useUpdateTask()
    const remove = useDeleteTask()
    const attachmentClient = useOwnerAttachmentClient()
    // Mídia colada na descrição entra já vinculada à tarefa (aba Anexos).
    const descriptionUploads = useTaskDescriptionUploads(attachmentClient, id)
    const [tab, setTab] = useState<TaskDetailTabId>("description")
    const [editing, setEditing] = useState(false)
    const [confirmDelete, setConfirmDelete] = useState(false)
    const [startRefinement, setStartRefinement] = useState(false)
    const clearStartRefinement = useCallback(() => setStartRefinement(false), [])
    const task = query.data
    const isEpic = task?.kind === "epic"
    const taskList = useTaskList(false)
    const dependencies = useTaskDependencies(id, !query.isError)
    const blockers = useMemo(() => dependencies.data?.blockers.map((item) => ({ key: item.blockerKey, label: item.label, title: item.task?.title ?? item.issue?.title ?? null })), [dependencies.data])
    const projects = options.data?.projects ?? []

    const view = query.isLoading ? "loading" : query.isError ? (apiErrorCode(query.error) === "TASK_NOT_FOUND" ? "missing" : "error") : "ready"

    return (
        <motion.section initial={{ opacity: 0, y: reduceMotion ? 0 : 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }} className="space-y-4">
            <div className="flex items-center justify-between gap-2">
                <div className="-ml-2 flex flex-wrap items-center gap-1">
                    <Button asChild variant="ghost" size="sm" className="gap-1.5">
                        <Link href={TASKS_PATH}>
                            <ArrowLeft className="h-4 w-4" aria-hidden /> Tarefas
                        </Link>
                    </Button>
                    <ReturnLink />
                </div>
                <Button type="button" variant="ghost" size="sm" className="gap-1.5" onClick={() => void query.refetch()} disabled={query.isFetching} aria-label="Atualizar tarefa">
                    <motion.span animate={{ rotate: query.isFetching ? 360 : 0 }} transition={query.isFetching ? { repeat: Infinity, duration: 0.9, ease: "linear" } : { duration: 0.2 }} className="inline-flex">
                        <RefreshCw className="h-4 w-4" aria-hidden />
                    </motion.span>
                    Atualizar
                </Button>
            </div>

            <AnimatePresence mode="wait" initial={false}>
                <motion.div key={view} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.2 }}>
                    {view === "loading" && (
                        <div className={TASK_DETAIL_GRID} aria-label="Carregando tarefa">
                            <div className="space-y-3">
                                <Skeleton className="h-8 w-2/3" />
                                <Skeleton className="h-64 w-full" />
                            </div>
                            <Skeleton className="h-96 w-full" />
                        </div>
                    )}
                    {view === "missing" && (
                        <EmptyState icon={FileSearch} title="Tarefa não encontrada" description="Ela pode ter sido excluída ou o endereço está incorreto.">
                            <Button asChild size="sm" variant="outline">
                                <Link href={TASKS_PATH}>Voltar para Tarefas</Link>
                            </Button>
                        </EmptyState>
                    )}
                    {view === "error" && <ErrorState title="Não foi possível carregar a tarefa" description={apiErrorMessage(query.error, "Tente novamente.")} onRetry={() => void query.refetch()} />}
                    {view === "ready" && task && (
                        <div className="space-y-4">
                            <header className="space-y-2">
                                <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                                <div className="min-w-0 space-y-1.5">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <span className="font-mono text-sm font-semibold text-primary">{task.code}</span>
                                        <TaskTypeBadge type={task.taskType} long />
                                        {task.archived && <ArchivedBadge />}
                                        {task.issue?.notice && <IssueNoticeBadge notice={task.issue.notice} />}
                                    </div>
                                    <h1 className="break-words text-xl font-semibold leading-tight md:text-2xl">{task.title}</h1>
                                </div>
                                <div className="flex shrink-0 flex-wrap items-center gap-2">
                                    <TimerIndicator />
                                    <TaskColumnMenu task={task} columns={board.columns} moving={flow.movingId === task.id} onMove={(current, column) => flow.move(current, column)} size="default" />
                                    {/* A tarefa principal de um épico não é executada: sem refinamento nem mesa. */}
                                    {!isEpic && <RefineTaskButton taskId={task.id} onOpen={() => { setTab("spec"); setStartRefinement(true) }} />}
                                    <TaskSummaryButton taskId={task.id} taskCode={task.code} />
                                    {!isEpic && <WorkbenchButton taskId={task.id} projectId={task.project?.id ?? null} />}
                                    {!isEpic && !task.epicId && !task.archived && (
                                        <Button asChild variant="outline" size="icon" className="h-9 w-9">
                                            <Link href={epicConvertPath(task.id)} aria-label="Converter em épico" title="Converter em épico">
                                                <Target className="h-4 w-4" aria-hidden />
                                            </Link>
                                        </Button>
                                    )}
                                    {task.issue && <IssueIconButton url={task.issue.url} repo={task.issue.repo} number={task.issue.number} />}
                                    <Button type="button" variant="outline" size="icon" className="h-9 w-9" onClick={() => setEditing(true)} aria-label="Editar tarefa" title="Editar tarefa">
                                        <Pencil className="h-4 w-4" aria-hidden />
                                    </Button>
                                    <Button type="button" variant="outline" size="icon" className="h-9 w-9 text-destructive hover:text-destructive" onClick={() => setConfirmDelete(true)} aria-label="Excluir tarefa" title="Excluir tarefa">
                                        <Trash2 className="h-4 w-4" aria-hidden />
                                    </Button>
                                </div>
                                </div>
                                {task.summary && <TaskSummaryCard summary={task.summary} />}
                                {(task.tags?.length ?? 0) > 0 && <TaskTagsBadge tags={task.tags ?? []} max={6} />}
                            </header>

                            <div className={cn(TASK_DETAIL_GRID, "items-start")}>
                                <div className="min-w-0 space-y-4">
                                    {isEpic && <EpicPanel epicId={task.id} columns={board.columns} tasks={taskList.data?.tasks ?? []} />}
                                    <Card className="min-w-0">
                                        <CardContent className="space-y-4 pt-4">
                                            {editing ? (
                                                <TaskEditForm
                                                    task={task}
                                                    projects={projects}
                                                    columns={board.columns}
                                                    tasks={taskList.data?.tasks}
                                                    blockers={blockers}
                                                    uploading={descriptionUploads.active > 0}
                                                    attachments={<TaskAttachmentsTab task={task} />}
                                                    uploads={descriptionUploads.media}
                                                    onClose={() => setEditing(false)}
                                                />
                                            ) : (
                                                <TaskLineCommentsProvider task={task} onTab={setTab}>
                                                    <TaskDetailTabs
                                                        task={task}
                                                        value={tab}
                                                        onValueChange={setTab}
                                                        specSlot={isEpic ? undefined : <RefinementPanel taskId={task.id} taskCode={task.code} autoStart={startRefinement} onAutoStarted={clearStartRefinement} />}
                                                        extraTabs={isEpic ? undefined : [{ id: "observability", label: "Observabilidade", content: <TaskObservabilityTab taskId={task.id} /> }]}
                                                    />
                                                </TaskLineCommentsProvider>
                                            )}
                                        </CardContent>
                                    </Card>
                                </div>
                                <TaskDetailSidebar task={task} links={
                                    <>
                                        <TaskDependenciesCard taskId={task.id} onEdit={() => setEditing(true)} />
                                        {task.epicId && <TaskHealthCard epicId={task.epicId} taskId={task.id} code={task.code} />}
                                    </>
                                } updating={update.isPending} onUpdate={(priority) => update.mutate({ task, body: { priority }, patch: { priority }, success: `${task.code} com prioridade ${priority}` })} />
                            </div>
                        </div>
                    )}
                </motion.div>
            </AnimatePresence>

            <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Excluir a tarefa {task?.code}?</AlertDialogTitle>
                        <AlertDialogDescription>Ela sai do quadro, junto com comentários e horas apontadas. Não dá para desfazer.</AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Cancelar</AlertDialogCancel>
                        <AlertDialogAction
                            className="bg-destructive text-white hover:bg-destructive/90"
                            onClick={async () => {
                                if (!task) return
                                try {
                                    await remove.mutateAsync(task)
                                    router.push(TASKS_PATH)
                                } catch {
                                    // Toast já mostrado.
                                }
                            }}
                        >
                            Excluir
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </motion.section>
    )
}
