"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { AnimatePresence, motion, useReducedMotion } from "framer-motion"
import { ArrowLeft, ArrowRight, ClipboardCheck, GitBranch, ListTree, Loader2, Play, Target } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { WizardStepper } from "@/components/wizard/WizardStepper"
import { usePersistentState } from "@/hooks/usePersistentState"
import { taskPathOrId } from "@/features/tasks/constants"
import type { ProjectRef, TaskDto } from "@/features/tasks/types"
import { useEpicOperationMutations } from "../../hooks/useEpicOperation"
import { issueRefKey, taskKey } from "../../keys"
import type { ConversionPreviewDto } from "../../types"
import { convertRequest, createRequest, dependencyProblems, draftPending, epicDraftSchema, transfersOf, type EpicDraft } from "../../wizard-draft"
import { useEpics } from "../EpicsProvider"
import { CandidatesList } from "./CandidatesList"
import { ChildrenStep } from "./ChildrenStep"
import { ConvertIdentityStep } from "./ConvertIdentityStep"
import { DependenciesStep } from "./DependenciesStep"
import { EpicWizardSkeleton } from "./EpicWizardSkeleton"
import { ExecutionStep } from "./ExecutionStep"
import { IdentityStep } from "./IdentityStep"
import { OperationProgress } from "./OperationProgress"
import { ReviewStep } from "./ReviewStep"

const STEPS = [
    { id: "identity", label: "Identificação", icon: Target },
    { id: "children", label: "Entregas", icon: ListTree },
    { id: "dependencies", label: "Dependências", icon: GitBranch },
    { id: "execution", label: "Execução", icon: Play },
    { id: "review", label: "Revisão", icon: ClipboardCheck },
] as const

const storedDraft = epicDraftSchema.nullable()

interface EpicWizardProps {
    storageKey: string
    /** Rascunho de partida, com uma chave de operação nova. */
    createDraft: () => EpicDraft
    projects: readonly ProjectRef[]
    tasks: readonly TaskDto[]
    /** Conversão de uma tarefa existente. */
    preview?: ConversionPreviewDto
}

/** Assistente de épicos (criação e conversão): rascunho salvo no navegador, revisão e operação retomável. */
export function EpicWizard({ storageKey, createDraft, projects, tasks, preview }: EpicWizardProps) {
    const router = useRouter()
    const reduceMotion = useReducedMotion()
    const { byId } = useEpics()
    const { value: draft, setValue, ready } = usePersistentState<EpicDraft | null>(storageKey, storedDraft, null)
    const { start } = useEpicOperationMutations()
    const [leaving, setLeaving] = useState(false)
    const [discarding, setDiscarding] = useState(false)
    // Remonta os formulários ao recomeçar: eles só leem o rascunho ao abrir.
    const [session, setSession] = useState(0)

    useEffect(() => {
        if (ready && !draft && !leaving) setValue(createDraft())
    }, [ready, draft, leaving, setValue, createDraft])

    const update = useCallback((change: (current: EpicDraft) => EpicDraft) => setValue((current) => (current ? change(current) : current)), [setValue])
    const patchIdentity = useCallback((identity: EpicDraft["identity"]) => update((current) => ({ ...current, identity })), [update])
    const patchExecution = useCallback((execution: EpicDraft["execution"]) => update((current) => ({ ...current, execution })), [update])
    const patchConversion = useCallback((patch: Partial<EpicDraft>) => update((current) => ({ ...current, ...patch })), [update])

    const taskById = useMemo(() => new Map(tasks.map((task) => [task.id, task])), [tasks])
    const labels = useMemo(() => {
        const map = new Map(tasks.map((task) => [taskKey(task.id), task.code]))
        for (const candidate of preview?.candidates ?? []) {
            map.set(candidate.task ? taskKey(candidate.task.id) : issueRefKey(candidate.issue!), candidate.task?.code ?? `${candidate.issue!.repo}#${candidate.issue!.number}`)
            for (const item of candidate.dependencies) if (!item.blocker.startsWith("item:") && !map.has(item.blocker)) map.set(item.blocker, item.label)
        }
        return map
    }, [tasks, preview])
    const known = useCallback((key: string) => labels.get(key), [labels])

    if (!ready || !draft || leaving) return <EpicWizardSkeleton />

    const restart = () => {
        setValue(createDraft())
        setSession((current) => current + 1)
        setDiscarding(false)
    }
    if (draft.submitted) {
        return (
            <OperationProgress
                operationKey={draft.key}
                restartLabel={preview ? "Recomeçar a conversão" : "Criar outro épico"}
                onRestart={restart}
                onEdit={() => update((current) => ({ ...current, submitted: false, step: STEPS.length - 1 }))}
                onOpen={(operation) => {
                    // Concluída: o rascunho não serve mais. Com falha parcial, ele fica para tentar de novo.
                    if (operation.status === "done") {
                        setLeaving(true)
                        setValue(null)
                    }
                    router.push(taskPathOrId(operation.epicCode ?? undefined, operation.epicTaskId!))
                }}
            />
        )
    }

    const rootTaskId = preview?.task.id
    const problems = dependencyProblems(draft, known, rootTaskId)
    const transfers = transfersOf(draft, (taskId) => {
        const task = taskById.get(taskId)
        return task && (task.epicId ? (byId.get(task.epicId)?.code ?? "outro épico") : null)
    })
    const pending = draftPending(draft, preview ? "convert" : "create", problems, transfers.length)
    const firstPending = pending.findIndex((fields) => fields.length > 0)
    const maxReachable = firstPending < 0 ? STEPS.length - 1 : firstPending
    const step = Math.min(draft.step, maxReachable)
    const last = step === STEPS.length - 1
    const goTo = (next: number) => update((current) => ({ ...current, step: next }))
    const submit = async () => {
        try {
            await start.mutateAsync(preview ? { kind: "convert", input: convertRequest(draft, preview.task.id) } : { kind: "create", input: createRequest(draft) })
            update((current) => ({ ...current, submitted: true }))
        } catch {
            // Toast já mostrado; a revisão fica aberta. Reenviar usa a mesma chave e não duplica nada.
        }
    }

    return (
        <div className="space-y-6">
            <WizardStepper steps={STEPS} current={step} maxReachable={maxReachable} pending={pending} disabled={start.isPending} onStepClick={goTo} aria-label="Etapas do épico" />
            <Card>
                <CardContent className="pt-6">
                    <AnimatePresence mode="wait" initial={false}>
                        <motion.div
                            key={`${session}-${STEPS[step]!.id}`}
                            initial={reduceMotion ? false : { opacity: 0, x: 12 }}
                            animate={{ opacity: 1, x: 0 }}
                            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, x: -12 }}
                            transition={{ duration: 0.18 }}
                        >
                            {step === 0 && (preview ? <ConvertIdentityStep draft={draft} preview={preview} onChange={patchConversion} /> : <IdentityStep value={draft.identity} onChange={patchIdentity} projects={projects} />)}
                            {step === 1 && (
                                <div className="space-y-5">
                                    {preview && <CandidatesList draft={draft} preview={preview} onChange={update} />}
                                    <ChildrenStep draft={draft} onChange={update} projects={projects} tasks={tasks} rootTaskId={rootTaskId} />
                                </div>
                            )}
                            {step === 2 && <DependenciesStep draft={draft} onChange={update} tasks={tasks} known={known} problems={problems} preview={preview} rootTaskId={rootTaskId} />}
                            {step === 3 && <ExecutionStep value={draft.execution} onChange={patchExecution} />}
                            {step === 4 && <ReviewStep draft={draft} projects={projects} known={known} transfers={transfers} onTransferChange={(transfer) => update((current) => ({ ...current, transfer }))} preview={preview} />}
                        </motion.div>
                    </AnimatePresence>
                    <div className="mt-6 flex flex-wrap items-center gap-2 border-t pt-4">
                        <Button type="button" variant="ghost" size="sm" disabled={start.isPending} onClick={() => setDiscarding(true)}>
                            Descartar rascunho
                        </Button>
                        <div className="ml-auto flex gap-2">
                            {step > 0 && (
                                <Button type="button" variant="outline" disabled={start.isPending} onClick={() => goTo(step - 1)}>
                                    <ArrowLeft className="h-4 w-4" aria-hidden /> Voltar
                                </Button>
                            )}
                            {last ? (
                                <Button type="button" disabled={start.isPending || firstPending >= 0 || Boolean(preview?.problems.length)} onClick={() => void submit()}>
                                    {start.isPending && <Loader2 className="animate-spin" aria-hidden />} {preview ? "Converter em épico" : "Criar épico"}
                                </Button>
                            ) : (
                                <Button type="button" disabled={maxReachable <= step} onClick={() => goTo(step + 1)}>
                                    Continuar <ArrowRight className="h-4 w-4" aria-hidden />
                                </Button>
                            )}
                        </div>
                    </div>
                </CardContent>
            </Card>
            <ConfirmDialog open={discarding} onOpenChange={setDiscarding} title="Descartar o rascunho?" description="O que foi preenchido neste assistente será apagado. Nenhuma tarefa é alterada." confirmLabel="Descartar" variant="destructive" onConfirm={restart} />
        </div>
    )
}
