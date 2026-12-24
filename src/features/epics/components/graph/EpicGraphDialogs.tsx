"use client"

import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { planBulkArchive } from "@/features/tasks/bulk-items"
import { useBulkTasks } from "@/features/tasks/hooks/useBulkTasks"
import { useTaskDetail } from "@/features/tasks/hooks/useTasks"
import type { TaskDto } from "@/features/tasks/types"
import { apiErrorMessage } from "@/lib/api"
import type { EpicExecutionDto } from "../../execution/types"
import { connectionProblem, connectOperation } from "../../graph/draft"
import type { EpicGraphDto, GraphNodeDto } from "../../graph/types"
import { useEpicChildrenMutations } from "../../hooks/useEpics"
import type { EpicStructureDraft } from "../../hooks/useEpicStructureDraft"
import type { GraphDialog, TaskNode } from "../../hooks/useGraphActions"
import { taskKey } from "../../keys"
import { EpicExecutionDialogs } from "../execution/EpicExecutionDialogs"
import { NewTaskDialog } from "./edit/NewTaskDialog"
import { PickTaskDialog } from "./edit/PickTaskDialog"
import { ReviewStructureDialog } from "./edit/ReviewStructureDialog"
import { EpicRootDialogs } from "./EpicRootDialogs"
import { StartWorkbenchDialog } from "./StartWorkbenchDialog"
import { TransferDialog } from "./TransferDialog"

interface EpicGraphDialogsProps {
    dialog: GraphDialog | null
    /** Grafo como está na tela (com o rascunho aplicado). */
    graph: Pick<EpicGraphDto, "epic" | "nodes" | "edges">
    draft: EpicStructureDraft
    execution: EpicExecutionDto | undefined
    /** As entregas escolhidas foram iniciadas. */
    onStarted: () => void
    onClose: () => void
    /** Falha que precisa aparecer dentro do quadro (o toast fica fora da tela cheia). */
    onFailure: (message: string) => void
}

function ArchiveDialog({ node, onClose, onFailure }: { node: TaskNode } & Pick<EpicGraphDialogsProps, "onClose" | "onFailure">) {
    const task = useTaskDetail(node.task.id).data
    const { run, progress } = useBulkTasks()
    const confirm = async () => {
        if (!task) return
        const [result] = await run(`Arquivar ${node.label}`, planBulkArchive([task], true).items, { undoable: true })
        if (result && !result.ok) onFailure(result.error ?? "Não foi possível arquivar")
        onClose()
    }
    return (
        <ConfirmDialog
            open
            onOpenChange={(open) => !open && onClose()}
            title={`Arquivar ${node.label}?`}
            description="A tarefa sai do quadro. Quem depende dela continua esperando, a menos que a entrega já esteja comprovada."
            confirmLabel="Arquivar"
            variant="destructive"
            pending={!task || progress !== null}
            onConfirm={() => void confirm()}
        />
    )
}

const newId = () => crypto.randomUUID().replaceAll("-", "").slice(0, 12)

export function EpicGraphDialogs({ dialog, graph, draft, execution, onStarted, onClose, onFailure }: EpicGraphDialogsProps) {
    const { link, unlink } = useEpicChildrenMutations()
    if (!dialog) return null
    const { epic, nodes, edges } = graph
    const byKey = new Map(nodes.map((node) => [node.key, node]))
    const failed = (fallback: string) => (error: unknown) => onFailure(apiErrorMessage(error, fallback))

    const prerequisiteProblem = (task: TaskDto, target: GraphNodeDto) => {
        const key = taskKey(task.id)
        if (key === target.key) return "É a própria tarefa"
        if (edges.some((edge) => edge.type === "code_dependency" && edge.source === key && edge.target === target.key)) return "Já é pré-requisito"
        return byKey.has(key) ? (connectionProblem(graph, key, target.key) ?? false) : false
    }

    switch (dialog.type) {
        case "edit-epic":
        case "conclude-epic":
        case "reopen-epic":
            return <EpicRootDialogs type={dialog.type} epic={epic} onClose={onClose} onFailure={onFailure} />
        case "start-epic":
        case "resume-epic":
        case "pause-epic":
        case "start-tasks":
            return execution ? <EpicExecutionDialogs dialog={dialog} execution={execution} nodes={nodes} onClose={onClose} onDone={onStarted} onFailure={onFailure} /> : null
        case "start":
            return <StartWorkbenchDialog node={dialog.node} onClose={onClose} />
        case "transfer":
            return (
                <TransferDialog
                    label={dialog.node.label}
                    fromEpicId={epic.id}
                    pending={link.isPending}
                    onClose={onClose}
                    onConfirm={(target) =>
                        link.mutate(
                            { epicId: target.id, taskIds: [dialog.node.task.id], transfer: true, origins: { [dialog.node.task.id]: epic.id }, success: `${dialog.node.label} transferida para ${target.code}` },
                            { onSuccess: onClose, onError: failed("Não foi possível transferir") },
                        )
                    }
                />
            )
        case "unlink":
            return (
                <ConfirmDialog
                    open
                    onOpenChange={(open) => !open && onClose()}
                    title={`Desvincular ${dialog.node.label} do épico?`}
                    description="A tarefa continua no quadro e deixa de contar no progresso. As dependências dela são mantidas."
                    confirmLabel="Desvincular"
                    variant="destructive"
                    pending={unlink.isPending}
                    onConfirm={() => unlink.mutate({ epicId: epic.id, taskIds: [dialog.node.task.id] }, { onSuccess: onClose, onError: failed("Não foi possível desvincular") })}
                />
            )
        case "archive":
            return <ArchiveDialog key={dialog.node.key} node={dialog.node} onClose={onClose} onFailure={onFailure} />
        case "create": {
            const { after } = dialog
            return (
                <NewTaskDialog
                    after={after?.label ?? null}
                    onClose={onClose}
                    onSubmit={(title) => {
                        draft.push({ type: "create", id: newId(), title, projectId: after?.kind === "delivery" ? after.projectId : null, after: after?.key ?? null })
                        onClose()
                    }}
                />
            )
        }
        case "link":
            return (
                <PickTaskDialog
                    title="Vincular tarefa existente"
                    description="A tarefa entra no épico quando você salvar a estrutura."
                    confirmLabel="Incluir no rascunho"
                    warnTransfer
                    problem={(task) => (task.kind === "epic" ? "É um épico" : byKey.get(taskKey(task.id))?.kind === "delivery" ? "Já faz parte deste épico" : false)}
                    onClose={onClose}
                    onSubmit={(task) => {
                        draft.push({ type: "link", taskId: task.id, code: task.code, title: task.title, epicId: task.epicId ?? null, after: null })
                        onClose()
                    }}
                />
            )
        case "prerequisite": {
            const { node } = dialog
            return (
                <PickTaskDialog
                    title={`Adicionar pré-requisito a ${node.label}`}
                    description={`${node.label} só poderá começar depois da entrega da tarefa escolhida.`}
                    confirmLabel="Incluir no rascunho"
                    problem={(task) => prerequisiteProblem(task, node)}
                    onClose={onClose}
                    onSubmit={(task) => {
                        const key = taskKey(task.id)
                        draft.push(connectOperation(key, node.key, byKey.has(key) ? null : { code: task.code, title: task.title }))
                        onClose()
                    }}
                />
            )
        }
        case "connect": {
            const { source, target } = dialog
            return (
                <ConfirmDialog
                    open
                    onOpenChange={(open) => !open && onClose()}
                    title={`${target.label} dependerá da conclusão de ${source.label}`}
                    description={`“${target.title}” só poderá começar depois da entrega de “${source.title}”. A mudança fica no rascunho até você salvar.`}
                    confirmLabel="Incluir no rascunho"
                    onConfirm={() => {
                        draft.push(connectOperation(source.key, target.key))
                        onClose()
                    }}
                />
            )
        }
        case "review":
            return draft.impact ? (
                <ReviewStructureDialog
                    open
                    impact={draft.impact}
                    onClose={onClose}
                    onConfirm={() => {
                        draft.save()
                        onClose()
                    }}
                />
            ) : null
        case "discard":
            return (
                <ConfirmDialog
                    open
                    onOpenChange={(open) => !open && onClose()}
                    title="Descartar o rascunho?"
                    description="As mudanças ainda não salvas serão perdidas. Nada muda no épico nem no GitHub."
                    confirmLabel="Descartar"
                    variant="destructive"
                    onConfirm={() => {
                        draft.discard()
                        onClose()
                    }}
                />
            )
    }
}
