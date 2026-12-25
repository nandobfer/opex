"use client"

import type { ReactNode } from "react"
import { motion } from "framer-motion"
import { AlertCircle, CheckCircle2, Circle, Loader2, RotateCw } from "lucide-react"
import { ErrorState } from "@/components/feedback/ErrorState"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Progress } from "@/components/ui/progress"
import { Skeleton } from "@/components/ui/skeleton"
import { apiErrorMessage } from "@/lib/api"
import { useEpicOperation, useEpicOperationMutations } from "../../hooks/useEpicOperation"
import type { EpicOperationDto } from "../../types"

interface OperationProgressProps {
    operationKey: string
    /** Volta à edição: só enquanto nada foi criado. */
    onEdit: () => void
    onOpen: (operation: EpicOperationDto) => void
    /** Descarta o rascunho e começa outro. */
    onRestart: () => void
    restartLabel: string
}

const TITLES = { running: "Gravando o épico", done: "Épico pronto", failed: "Faltou concluir uma parte" } as const

type OperationItem = EpicOperationDto["items"][number]

/** Itens da operação com a situação de cada um. */
export function OperationItems({ items, action }: { items: readonly OperationItem[]; action?: (item: OperationItem) => ReactNode }) {
    return (
        <ul className="divide-y rounded-md border">
            {items.map((item) => (
                <li key={item.key} className="flex items-start gap-3 px-3 py-2 text-sm">
                    <motion.span key={item.status} initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ duration: 0.18 }} className="mt-0.5 shrink-0">
                        {item.status === "done" ? (
                            <CheckCircle2 className="h-4 w-4 text-success" aria-label="Concluído" />
                        ) : item.status === "failed" ? (
                            <AlertCircle className="h-4 w-4 text-destructive" aria-label="Falhou" />
                        ) : (
                            <Circle className="h-4 w-4 text-muted-foreground" aria-label="Pendente" />
                        )}
                    </motion.span>
                    <span className="min-w-0 flex-1">
                        <span className="block break-words">{item.label}</span>
                        {item.error && <span className="block break-words text-xs text-destructive">{item.error}</span>}
                    </span>
                    {action?.(item)}
                </li>
            ))}
        </ul>
    )
}

/** Andamento da operação item a item; a falha parcial continua de onde parou. */
export function OperationProgress({ operationKey, onEdit, onOpen, onRestart, restartLabel }: OperationProgressProps) {
    const operation = useEpicOperation(operationKey)
    const { resume } = useEpicOperationMutations()
    const { data } = operation

    if (!data) {
        return (
            <Card>
                <CardContent className="space-y-3 pt-6">
                    {operation.isError ? (
                        <>
                            <ErrorState title="Não foi possível acompanhar a operação" description={apiErrorMessage(operation.error)} onRetry={() => void operation.refetch()} />
                            <div className="flex justify-center">
                                <Button type="button" variant="ghost" size="sm" onClick={onEdit}>
                                    Voltar à revisão
                                </Button>
                            </div>
                        </>
                    ) : (
                        <div role="status" aria-label="Carregando andamento" className="space-y-3">
                            <Skeleton className="h-6 w-48" />
                            <Skeleton className="h-2 w-full" />
                            <Skeleton className="h-10 w-full" />
                            <Skeleton className="h-10 w-full" />
                        </div>
                    )}
                </CardContent>
            </Card>
        )
    }
    const done = data.items.filter((item) => item.status === "done").length
    const state = data.running ? "running" : data.status
    return (
        <Card>
            <CardContent className="space-y-5 pt-6">
                <div className="space-y-2" aria-live="polite">
                    <h2 className="text-base font-semibold">{TITLES[state]}</h2>
                    <p className="text-sm text-muted-foreground">
                        {done} de {data.items.length} concluídos
                        {state === "running" && ". Pode sair desta página: a gravação continua."}
                    </p>
                    <Progress value={data.items.length ? (done / data.items.length) * 100 : 0} aria-label="Andamento da operação" />
                    {data.error && state === "failed" && <p className="text-sm text-destructive">{data.error}</p>}
                </div>
                <OperationItems items={data.items} />
                {state !== "running" && (
                    <div className="flex flex-wrap justify-end gap-2 border-t pt-4">
                        <Button type="button" variant="ghost" onClick={onRestart}>
                            {restartLabel}
                        </Button>
                        {state === "failed" && !data.epicTaskId && (
                            <Button type="button" variant="outline" onClick={onEdit}>
                                Voltar à revisão
                            </Button>
                        )}
                        {data.epicTaskId && (
                            <Button type="button" variant={state === "done" ? "default" : "outline"} onClick={() => onOpen(data)}>
                                Abrir épico
                            </Button>
                        )}
                        {state === "failed" && (
                            <Button type="button" disabled={resume.isPending} onClick={() => resume.mutate(operationKey)}>
                                {resume.isPending ? <Loader2 className="animate-spin" aria-hidden /> : <RotateCw className="h-4 w-4" aria-hidden />} Tentar novamente
                            </Button>
                        )}
                    </div>
                )}
            </CardContent>
        </Card>
    )
}
