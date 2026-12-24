"use client"

import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react"
import dynamic from "next/dynamic"
import { PluginSlot } from "@/features/plugins/client/PluginSlot"
import { useRouter } from "next/navigation"
import { AnimatePresence, motion, useReducedMotion } from "framer-motion"
import { useQueryClient } from "@tanstack/react-query"
import { format } from "date-fns"
import { ptBR } from "date-fns/locale"
import { FilterX, ListTodo, RefreshCw } from "lucide-react"
import { TimerIndicator } from "@/features/time/components/TimerIndicator"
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
import { EmptyState } from "@/components/feedback/EmptyState"
import { ErrorState } from "@/components/feedback/ErrorState"
import { AnimatedNumber } from "@/components/motion/AnimatedNumber"
import { usePersistentState } from "@/hooks/usePersistentState"
import { apiErrorMessage } from "@/lib/api"
import { cn } from "@/lib/utils"
import { columnKeyOf, mergeVisibleOrder, type TaskColumnDto } from "../board"
import { TASK_NEW_PATH, TASK_VIEW_MODES, taskPath, type TaskViewMode } from "../constants"
import { applyTaskFilters, countActiveFilters, DEFAULT_TASK_FILTERS, knownColumns, TASK_FILTER_KEYS, TASK_FILTERS_STORAGE_KEY, taskFiltersSchema, visibleColumns, type TaskFilters } from "../filters"
import { useColumnMutations, useTaskBoard } from "../hooks/useTaskBoard"
import { TASKS_QUERY_KEY, useTaskList, useTaskOptions, useTasksRealtime, useUpdateTask } from "../hooks/useTasks"
import { useTaskBulkActions } from "../hooks/useTaskBulkActions"
import { useTaskListTelemetry } from "../hooks/useTaskListTelemetry"
import { useTaskMoveFlow } from "../hooks/useTaskMoveFlow"
import { useTaskSelection } from "../hooks/useTaskSelection"
import type { TaskDto } from "../types"
import { ColumnFormDialog } from "./ColumnFormDialog"
import { TaskCreationActions } from "./TaskCreationActions"
import { TaskBulkBar } from "./TaskBulkBar"
import { EpicMoveDialog } from "@/features/epics/components/dialogs/EpicMoveDialog"
import { EpicGallerySkeleton } from "@/features/epics/components/gallery/EpicGallerySkeleton"
import { EPICS_QUERY_KEY } from "@/features/epics/constants"
import { useEpics } from "@/features/epics/components/EpicsProvider"
import { useEpicMoveGuard } from "@/features/epics/hooks/useEpicMoveGuard"
import { useIsMobile } from "@/hooks/useMediaQuery"
import { TaskBoard } from "./TaskBoard"
import { TaskCompactList } from "./TaskCompactList"
import { TasksSkeleton } from "./TasksSkeleton"
import { TaskFiltersBar } from "./TaskFiltersBar"
import { TaskTable } from "./TaskTable"
import { TaskViewSwitch } from "./TaskViewSwitch"

const swap = { initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0, y: -8 }, transition: { duration: 0.2 } }

/** Sob demanda: o cálculo do grafo só carrega para quem abre a galeria. */
const EpicGallery = dynamic(() => import("@/features/epics/components/gallery/EpicGallery").then((module) => module.EpicGallery), { ssr: false, loading: () => <EpicGallerySkeleton /> })

/**
 * Tarefas dO Opex: kanban (arrastar muda a coluna), tabela ou galeria de épicos, com filtros salvos no navegador.
 * Atualiza sozinha pelo Pusher e pelo botão Atualizar; criar/editar em formulário próprio.
 */
export function TasksPage({ initialView }: { initialView?: TaskViewMode } = {}) {
    const router = useRouter()
    const reduceMotion = useReducedMotion()
    const queryClient = useQueryClient()
    const { value: storedFilters, setValue: setFilters, ready } = usePersistentState<TaskFilters>(TASK_FILTERS_STORAGE_KEY, taskFiltersSchema, DEFAULT_TASK_FILTERS)

    // Visualização pedida pela URL: vira a preferência e sai do endereço, para não prender a troca seguinte.
    useLayoutEffect(() => {
        if (!initialView) return
        setFilters((prev) => ({ ...prev, view: initialView }))
        router.replace("/tarefas", { scroll: false })
    }, [initialView, setFilters, router])

    const list = useTaskList(storedFilters.showArchived, ready)
    const options = useTaskOptions(ready)
    const board = useTaskBoard(ready)
    const allColumns = board.columns
    useTasksRealtime()
    const flow = useTaskMoveFlow(allColumns)
    const { byColumn } = useEpics()
    const { guard, dialog: epicMove } = useEpicMoveGuard()
    const columnMutations = useColumnMutations()
    const update = useUpdateTask()

    // Filtro Coluna sem colunas que não existem mais (ex.: coluna excluída).
    const filters = useMemo(() => {
        if (!board.data) return storedFilters
        const columns = knownColumns(allColumns, storedFilters.columns)
        return columns.length === storedFilters.columns.length ? storedFilters : { ...storedFilters, columns }
    }, [storedFilters, allColumns, board.data])

    // A galeria tem consulta, filtros e estados próprios.
    const gallery = ready && filters.view === "epics"
    const applyFilters = useTaskListTelemetry({ ready, gallery, list, filters, setFilters })

    const tasks = useMemo(() => list.data?.tasks ?? [], [list.data])
    const columns = useMemo(() => visibleColumns(allColumns, filters), [allColumns, filters])
    const visible = useMemo(() => applyTaskFilters(tasks, filters, { ignoreColumn: filters.view === "kanban" }), [tasks, filters])
    const shown = useMemo(() => {
        if (filters.view !== "kanban") return visible
        const keys = new Set(columns.map((column) => column.key))
        return visible.filter((task) => keys.has(columnKeyOf(task)))
    }, [visible, columns, filters.view])
    const rawCounts = useMemo(() => {
        const counts: Record<string, number> = {}
        // A tarefa principal fixa no topo da coluna do épico não conta.
        for (const task of tasks) if (byColumn.get(columnKeyOf(task))?.id !== task.id) counts[columnKeyOf(task)] = (counts[columnKeyOf(task)] ?? 0) + 1
        return counts
    }, [tasks, byColumn])

    // Colunas: criar/editar (diálogo) e excluir (confirmação).
    const [columnForm, setColumnForm] = useState<{ column: TaskColumnDto | null; afterKey: string | null } | null>(null)
    const [deleting, setDeleting] = useState<TaskColumnDto | null>(null)
    const columnActions = useMemo(
        () => ({
            onCreateAfter: (afterKey: string) => setColumnForm({ column: null, afterKey }),
            onEdit: (column: TaskColumnDto) => setColumnForm({ column, afterKey: null }),
            onDelete: (column: TaskColumnDto) => setDeleting(column),
            onShift: (key: string, direction: -1 | 1) => {
                const order = columns.map((column) => column.key)
                const index = order.indexOf(key)
                const to = index + direction
                if (index === -1 || to < 0 || to >= order.length) return
                ;[order[index], order[to]] = [order[to]!, order[index]!]
                columnMutations.reorder.mutate(mergeVisibleOrder(board.data?.layout ?? allColumns.map((column) => column.key), order))
            },
        }),
        [columns, allColumns, board.data, columnMutations.reorder],
    )
    const reorderColumns = useCallback(
        (visibleOrder: string[]) => columnMutations.reorder.mutate(mergeVisibleOrder(board.data?.layout ?? allColumns.map((column) => column.key), visibleOrder)),
        [columnMutations.reorder, board.data, allColumns],
    )

    // Tarefa: criar na página própria (/tarefas/nova); editar/excluir na página da tarefa.

    // Seleção (tabela e kanban): só as tarefas visíveis.
    const visibleIds = useMemo(() => shown.filter((task) => task.kind !== "epic").map((task) => task.id), [shown])
    const selection = useTaskSelection(visibleIds)
    const selectedTasks = useMemo(() => shown.filter((task) => selection.selected.has(task.id)), [shown, selection.selected])
    const bulk = useTaskBulkActions(selection.remove, allColumns)
    // Para a coluna de um épico, pergunta antes se a tarefa também passa a fazer parte dele.
    const move = (task: TaskDto, target: string, order?: number) => guard([task], target, () => flow.move(task, target, order))
    const moveMany = (selected: TaskDto[], target: string) => void guard(selected, target, () => bulk.move(selected, target))
    const updatingId = update.isPending ? (update.variables?.task.id ?? null) : null

    // Esc limpa a seleção (exceto com diálogo/menu aberto, que tratam o próprio Esc).
    const hasSelection = selection.selected.size > 0
    const clearSelection = selection.clear
    useEffect(() => {
        if (!hasSelection) return
        const onKey = (event: KeyboardEvent) => {
            if (event.key !== "Escape" || event.defaultPrevented) return
            if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], [data-radix-popper-content-wrapper]')) return
            clearSelection()
        }
        window.addEventListener("keydown", onKey)
        return () => window.removeEventListener("keydown", onKey)
    }, [hasSelection, clearSelection])

    const refreshing = list.isFetching || options.isFetching
    const refresh = useCallback(() => {
        void queryClient.invalidateQueries({ queryKey: [TASKS_QUERY_KEY] })
        void queryClient.invalidateQueries({ queryKey: [EPICS_QUERY_KEY] })
    }, [queryClient])
    const open = useCallback((task: TaskDto) => router.push(taskPath(task)), [router])
    const clearFilters = () => applyFilters((prev) => ({ ...prev, ...Object.fromEntries(TASK_FILTER_KEYS.map((key) => [key, DEFAULT_TASK_FILTERS[key]])) }) as TaskFilters)

    const projects = options.data?.projects ?? []
    const filtering = countActiveFilters(filters) > 0
    const view = gallery ? "epics" : !ready || list.isLoading ? "loading" : list.isError ? "error" : shown.length === 0 && (filtering || filters.view === "table") ? "empty" : filters.view
    // O skeleton do kanban usa a mesma altura do quadro (colunas até o fim da página).
    const kanbanLayout = view === "kanban" || (view === "loading" && filters.view === "kanban")
    const isMobile = useIsMobile()

    // No kanban o quadro precisa de altura definida para as colunas rolarem por dentro (o cabeçalho
    // alto do celular empurrava o conteúdo e a coluna colapsava). No celular cada coluna tem altura
    // fixa de `80vh` (ver `TaskColumn`), que define a altura do quadro sem medição em JS; no desktop
    // o `min-h-full` do flex já resolve.

    return (
        <motion.section
            initial={{ opacity: 0, y: reduceMotion ? 0 : 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            className={cn(kanbanLayout ? "flex flex-col gap-4 md:min-h-full" : "space-y-4")}
        >
            <header className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
                <div className="flex items-center gap-3">
                    <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/15 text-primary ring-1 ring-primary/30">
                        <ListTodo className="h-5 w-5" aria-hidden />
                    </span>
                    <div>
                        <h1 className="flex items-baseline gap-2 text-lg font-semibold md:text-2xl">
                            Tarefas
                            {list.data && !gallery && <AnimatedNumber value={shown.length} className="font-mono text-sm font-normal text-muted-foreground tabular-nums" />}
                        </h1>
                        <p className="text-sm text-muted-foreground">
                            {gallery ? "Seus épicos" : "Suas tarefas"}
                            {list.data?.fetchedAt && <> · atualizado às {format(new Date(list.data.fetchedAt), "HH:mm:ss", { locale: ptBR })}</>}
                        </p>
                    </div>
                </div>
                <div className="flex flex-col gap-2 md:flex-row md:flex-wrap md:items-center">
                    <TimerIndicator fullWidth />
                    <TaskViewSwitch value={filters.view} modes={TASK_VIEW_MODES} onChange={(next) => setFilters((prev) => ({ ...prev, view: next }))} className="w-full md:w-auto" />
                    <TaskCreationActions enabled={ready} />
                    <Button type="button" variant="outline" size="sm" className="h-9 gap-2" onClick={refresh} disabled={refreshing} aria-label="Atualizar tarefas">
                        <motion.span animate={{ rotate: refreshing ? 360 : 0 }} transition={refreshing ? { repeat: Infinity, duration: 0.9, ease: "linear" } : { duration: 0.2 }} className="inline-flex">
                            <RefreshCw className="h-4 w-4" aria-hidden />
                        </motion.span>
                        Atualizar
                    </Button>
                </div>
            </header>

            {/* Slot `tasks.header` (OPE-172): blocos dos plugins acima do quadro (sem plugin, nada muda). */}
            <PluginSlot name="tasks.header" props={{}} className="grid shrink-0 gap-4 md:grid-cols-2" skeletonClassName="h-20" />

            <AnimatePresence initial={false}>
                {ready && !gallery && (
                    <motion.div key="filters" {...swap}>
                        <TaskFiltersBar filters={filters} setFilters={applyFilters} total={shown.length} tasks={tasks} options={options.data} columns={allColumns} />
                    </motion.div>
                )}
            </AnimatePresence>

            <AnimatePresence mode="wait" initial={false}>
                <motion.div key={view} {...swap} className={cn(kanbanLayout && "flex min-h-0 flex-col md:flex-1 md:basis-0")}>
                    {view === "epics" && <EpicGallery />}
                    {view === "loading" && <TasksSkeleton kanban={filters.view === "kanban"} columns={columns} mobile={isMobile} />}
                    {view === "error" && <ErrorState title="Não foi possível carregar as tarefas" description={apiErrorMessage(list.error, "Tente novamente.")} onRetry={refresh} />}
                    {view === "empty" && (
                        <EmptyState
                            icon={filtering ? FilterX : ListTodo}
                            title={filtering ? "Nenhuma tarefa com estes filtros" : "Nenhuma tarefa ainda"}
                            description={filtering ? "Ajuste ou limpe os filtros para ver mais tarefas." : projects.length === 0 ? "Vincule um repositório em Integrações › GitHub para começar." : "Crie a primeira tarefa."}
                            actionLabel={filtering ? "Limpar filtros" : projects.length > 0 ? "Nova tarefa" : undefined}
                            onAction={filtering ? clearFilters : projects.length > 0 ? () => router.push(TASK_NEW_PATH) : undefined}
                        />
                    )}
                    {view === "kanban" && (
                        <div className="flex min-h-0 flex-col max-md:block md:flex-1 md:basis-0">
                            <TaskBoard
                                tasks={visible}
                                columns={columns}
                                rawCounts={rawCounts}
                                sort={filters.sort}
                                movingId={flow.movingId}
                                selection={selection}
                                actions={columnActions}
                                onMove={move}
                                onMoveMany={moveMany}
                                onReorderColumns={reorderColumns}
                                onOpen={open}
                            />
                        </div>
                    )}
                    {view === "table" &&
                        (isMobile ? (
                            <TaskCompactList
                                tasks={visible}
                                columns={allColumns}
                                sort={filters.tableSort}
                                onSortChange={(tableSort) => setFilters((prev) => ({ ...prev, tableSort }))}
                                movingId={flow.movingId}
                                updatingId={updatingId}
                                selection={selection}
                                onMove={(task, column) => void move(task, column)}
                                onUpdate={(task, change) => update.mutate({ task, body: change, patch: change, success: `${task.code} com prioridade ${change.priority}` })}
                                onOpen={open}
                            />
                        ) : (
                            <TaskTable
                                tasks={visible}
                                columns={allColumns}
                                sort={filters.tableSort}
                                onSortChange={(tableSort) => setFilters((prev) => ({ ...prev, tableSort }))}
                                movingId={flow.movingId}
                                updatingId={updatingId}
                                selection={selection}
                                onMove={(task, column) => void move(task, column)}
                                onUpdate={(task, change) => update.mutate({ task, body: change, patch: change, success: `${task.code} com prioridade ${change.priority}` })}
                                onOpen={open}
                            />
                        ))}
                </motion.div>
            </AnimatePresence>

            {view !== "loading" && !gallery && (
                <TaskBulkBar
                    tasks={selectedTasks}
                    columns={allColumns}
                    progress={bulk.progress}
                    onMove={(column) => moveMany(selectedTasks, column)}
                    onPriority={(priority) => bulk.prioritize(selectedTasks, priority)}
                    onArchive={(value) => bulk.archive(selectedTasks, value)}
                    onClear={selection.clear}
                />
            )}

            <EpicMoveDialog {...epicMove} />

            <ColumnFormDialog
                open={columnForm !== null}
                column={columnForm?.column ?? null}
                submitting={columnMutations.create.isPending || columnMutations.update.isPending}
                onClose={() => setColumnForm(null)}
                onSubmit={async (values) => {
                    if (!columnForm) return
                    try {
                        if (columnForm.column) await columnMutations.update.mutateAsync({ key: columnForm.column.key, input: values })
                        else await columnMutations.create.mutateAsync({ ...values, afterKey: columnForm.afterKey })
                        setColumnForm(null)
                    } catch {
                        // Toast já mostrado; o diálogo fica aberto para corrigir.
                    }
                }}
            />

            <AlertDialog open={deleting !== null} onOpenChange={(next) => !next && setDeleting(null)}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Excluir a coluna &quot;{deleting?.name}&quot;?</AlertDialogTitle>
                        <AlertDialogDescription>A coluna está vazia e some do quadro, dos filtros e da tabela.</AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Cancelar</AlertDialogCancel>
                        <AlertDialogAction
                            onClick={() => {
                                if (deleting) columnMutations.remove.mutate(deleting)
                                setDeleting(null)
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
