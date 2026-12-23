"use client"

import Link from "next/link"
import { motion, useReducedMotion } from "framer-motion"
import { Github } from "lucide-react"
import { EmptyState } from "@/components/feedback/EmptyState"
import { ErrorState } from "@/components/feedback/ErrorState"
import { Button } from "@/components/ui/button"
import { randomId } from "@/lib/random-id"
import { useTaskList, useTaskOptions } from "@/features/tasks/hooks/useTasks"
import type { TaskDto } from "@/features/tasks/types"
import { emptyDraft, EPIC_DRAFT_STORAGE_KEY } from "../../wizard-draft"
import { EpicWizard } from "./EpicWizard"
import { EpicWizardHeader } from "./EpicWizardHeader"
import { EpicWizardSkeleton } from "./EpicWizardSkeleton"

const createDraft = () => emptyDraft(randomId())
const NO_TASKS: TaskDto[] = []

/** Novo épico (`/tarefas/epicos/novo`). */
export function EpicCreatePage() {
    const reduceMotion = useReducedMotion()
    const options = useTaskOptions()
    const tasks = useTaskList(false)
    const projects = options.data?.projects ?? []
    return (
        <motion.section initial={{ opacity: 0, y: reduceMotion ? 0 : 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }} className="space-y-6">
            <EpicWizardHeader title="Novo épico" description="A tarefa principal, a coluna no quadro e as entregas com as dependências." />
            {options.isError || tasks.isError ? (
                <ErrorState
                    onRetry={() => {
                        void options.refetch()
                        void tasks.refetch()
                    }}
                />
            ) : options.isLoading || tasks.isLoading ? (
                <EpicWizardSkeleton />
            ) : projects.length === 0 ? (
                <EmptyState icon={Github} title="Nenhum repositório vinculado" description="Vincule um repositório em Integrações › GitHub para criar épicos.">
                    <Button asChild size="sm" variant="outline">
                        <Link href="/integracoes/github">Ir para a integração GitHub</Link>
                    </Button>
                </EmptyState>
            ) : (
                <EpicWizard storageKey={EPIC_DRAFT_STORAGE_KEY} createDraft={createDraft} projects={projects} tasks={tasks.data?.tasks ?? NO_TASKS} />
            )}
        </motion.section>
    )
}
