"use client"

import { useState } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { Loader2, Pencil, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { ErrorState } from "@/components/feedback/ErrorState"
import { ItemNameLink } from "@/components/list/ItemNameLink"
import { listItem } from "@/components/motion/presets"
import { apiErrorMessage } from "@/lib/api"
import { taskPath } from "@/features/tasks/constants"
import { useTaskDependencies, useTaskDependencyMutations } from "../../hooks/useTaskDependencies"
import type { DependencyWithSyncDto } from "../../types"
import { DependencyExceptionDialog } from "./DependencyExceptionDialog"
import { DependencyRow } from "./DependencyRow"

/** Dependências da tarefa: o que ela espera e o que ela desbloqueia. */
export function TaskDependenciesCard({ taskId, onEdit }: { taskId: string; onEdit: () => void }) {
    const query = useTaskDependencies(taskId)
    const { set, setException, check } = useTaskDependencyMutations(taskId)
    const [excepting, setExcepting] = useState<DependencyWithSyncDto | null>(null)
    const data = query.data
    const pending = set.isPending || setException.isPending

    return (
        <Card>
            <CardContent className="space-y-3 pt-4">
                <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold">Dependências</h2>
                    <span className="flex gap-1">
                        {Boolean(data?.blockers.length) && (
                            <Button type="button" variant="ghost" size="icon" className="h-7 w-7" onClick={() => check.mutate()} disabled={check.isPending} aria-label="Verificar entregas no GitHub" title="Verificar entregas no GitHub">
                                {check.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <RefreshCw className="h-3.5 w-3.5" aria-hidden />}
                            </Button>
                        )}
                        <Button type="button" variant="ghost" size="icon" className="h-7 w-7" onClick={onEdit} aria-label="Editar dependências" title="Editar dependências">
                            <Pencil className="h-3.5 w-3.5" aria-hidden />
                        </Button>
                    </span>
                </div>
                {query.isLoading ? (
                    <div className="space-y-2" aria-label="Carregando dependências">
                        <Skeleton className="h-3 w-24" />
                        <Skeleton className="h-16 w-full" />
                    </div>
                ) : !data ? (
                    <ErrorState title="Não foi possível carregar" description={apiErrorMessage(query.error, "Tente novamente.")} onRetry={() => void query.refetch()} />
                ) : (
                    <>
                        <section className="space-y-1.5" aria-label="Depende de">
                            <h3 className="text-[11px] uppercase tracking-wide text-muted-foreground">Depende de</h3>
                            {!data.blockers.length && <p className="text-xs text-muted-foreground">Nenhum pré-requisito.</p>}
                            <ul className="space-y-1.5">
                                <AnimatePresence initial={false}>
                                    {data.blockers.map((item) => (
                                        <motion.li key={item.id} variants={listItem} initial="hidden" animate="visible" exit="exit">
                                            <DependencyRow
                                                dependency={item}
                                                enforced={data.enforced}
                                                pending={pending}
                                                onRemove={() => set.mutate(data.blockers.filter((other) => other.id !== item.id).map((other) => other.blockerKey))}
                                                onException={() => setExcepting(item)}
                                                onUndoException={() => setException.mutate({ dependencyId: item.id, reason: null })}
                                            />
                                        </motion.li>
                                    ))}
                                </AnimatePresence>
                            </ul>
                            {!data.enforced && data.blockers.length > 0 && <p className="text-[11px] text-muted-foreground">Fora de um épico, as dependências são só informativas.</p>}
                            {data.blocked && data.workbenchActive && <p className="text-[11px] text-warning">A mesa já está aberta e não foi interrompida.</p>}
                        </section>
                        {data.unlocks.length > 0 && (
                            <section className="space-y-1.5" aria-label="Desbloqueia">
                                <h3 className="text-[11px] uppercase tracking-wide text-muted-foreground">Desbloqueia</h3>
                                <ul className="space-y-1">
                                    {data.unlocks.map(({ task }) => (
                                        <li key={task.id} className="flex min-w-0 items-center gap-2 text-xs">
                                            <span className="shrink-0 font-mono font-semibold text-primary">{task.code}</span>
                                            <ItemNameLink href={taskPath(task)}>{task.title}</ItemNameLink>
                                        </li>
                                    ))}
                                </ul>
                            </section>
                        )}
                    </>
                )}
            </CardContent>
            <DependencyExceptionDialog
                dependency={excepting}
                submitting={setException.isPending}
                onClose={() => setExcepting(null)}
                onSubmit={async (reason) => {
                    if (!excepting) return
                    try {
                        await setException.mutateAsync({ dependencyId: excepting.id, reason })
                        setExcepting(null)
                    } catch {
                        // Toast já mostrado; o diálogo fica aberto.
                    }
                }}
            />
        </Card>
    )
}
