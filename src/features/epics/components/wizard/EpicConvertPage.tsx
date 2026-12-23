"use client"

import { useCallback } from "react"
import { motion, useReducedMotion } from "framer-motion"
import { Loader2, RotateCw } from "lucide-react"
import { ErrorState } from "@/components/feedback/ErrorState"
import { Button } from "@/components/ui/button"
import { apiErrorMessage } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import { taskPath } from "@/features/tasks/constants"
import { useTaskList, useTaskOptions } from "@/features/tasks/hooks/useTasks"
import type { TaskDto } from "@/features/tasks/types"
import { useConversionPreview } from "../../hooks/useEpicOperation"
import { draftFromPreview, epicConvertStorageKey } from "../../wizard-draft"
import { EpicWizard } from "./EpicWizard"
import { EpicWizardHeader } from "./EpicWizardHeader"
import { EpicWizardSkeleton } from "./EpicWizardSkeleton"

const NO_TASKS: TaskDto[] = []

/** Conversão em épico (`/tarefas/epicos/converter/<id>`): nada é gravado antes da confirmação na revisão. */
export function EpicConvertPage({ taskId }: { taskId: string }) {
    const reduceMotion = useReducedMotion()
    const preview = useConversionPreview(taskId)
    const options = useTaskOptions()
    const tasks = useTaskList(false)
    const { data } = preview
    const createDraft = useCallback(() => draftFromPreview(data!, randomId()), [data])
    const failed = preview.isError || options.isError || tasks.isError
    return (
        <motion.section initial={{ opacity: 0, y: reduceMotion ? 0 : 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }} className="space-y-6">
            <EpicWizardHeader
                title={data ? `Converter ${data.task.code} em épico` : "Converter em épico"}
                description="Confira o que foi encontrado no Opex e no GitHub. Nada é gravado antes da confirmação."
                back={data ? { href: taskPath(data.task), label: data.task.code } : undefined}
                actions={
                    data && (
                        <Button type="button" variant="outline" size="sm" disabled={preview.isFetching} onClick={() => void preview.refetch()}>
                            {preview.isFetching ? <Loader2 className="animate-spin" aria-hidden /> : <RotateCw className="h-4 w-4" aria-hidden />} Buscar de novo
                        </Button>
                    )
                }
            />
            {failed ? (
                <ErrorState
                    title="Não foi possível montar a prévia"
                    description={apiErrorMessage(preview.error ?? options.error ?? tasks.error)}
                    onRetry={() => {
                        void preview.refetch()
                        void options.refetch()
                        void tasks.refetch()
                    }}
                />
            ) : !data || options.isLoading || tasks.isLoading ? (
                <EpicWizardSkeleton />
            ) : (
                <EpicWizard storageKey={epicConvertStorageKey(taskId)} createDraft={createDraft} projects={options.data?.projects ?? []} tasks={tasks.data?.tasks ?? NO_TASKS} preview={data} />
            )}
        </motion.section>
    )
}
