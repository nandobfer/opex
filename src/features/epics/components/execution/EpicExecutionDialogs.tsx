"use client"

import { useState, type ReactNode } from "react"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Field } from "@/components/ui/field"
import { Textarea } from "@/components/ui/textarea"
import { apiErrorMessage } from "@/lib/api"
import { PAUSE_REASON_MAX } from "../../execution/constants"
import { INELIGIBLE_LABELS, type IneligibleReason } from "../../execution/eligibility"
import { retainedIds, startableIds, startForecast, type StartForecast } from "../../execution/status"
import type { EpicExecutionDto } from "../../execution/types"
import type { GraphNodeDto } from "../../graph/types"
import { useEpicExecutionMutations } from "../../hooks/useEpicExecution"
import type { ExecutionDialog } from "../../hooks/useGraphActions"

interface EpicExecutionDialogsProps {
    dialog: ExecutionDialog
    execution: EpicExecutionDto
    nodes: readonly GraphNodeDto[]
    onClose: () => void
    onDone: () => void
    onFailure: (message: string) => void
}

const workbenches = (count: number) => (count === 1 ? "1 mesa" : `${count} mesas`)
const deliveries = (count: number) => (count === 1 ? "1 entrega" : `${count} entregas`)
const total = (rows: readonly StartForecast[], key: "now" | "later") => rows.reduce((sum, row) => sum + row[key], 0)

/** Impedimento que o dono pode resolver ou que explica a espera; o que já anda ou terminou não entra. */
const EXPLAINED: ReadonlySet<IneligibleReason> = new Set(["blocked", "no_central", "central_disabled", "no_queue", "failed", "withdrawn", "awaiting_release"])

function Facts({ label, children }: { label: string; children: ReactNode }) {
    return (
        <ul aria-label={label} className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
            {children}
        </ul>
    )
}

function Forecast({ rows, nodes }: { rows: readonly StartForecast[]; nodes: readonly GraphNodeDto[] }) {
    return (
        <Facts label="Vagas por central">
            {rows.map(({ projectId, now, later, central }) => (
                <li key={projectId}>
                    <span className="font-medium text-foreground">{nodes.find((node) => node.projectId === projectId)?.projectName ?? "Repositório"}</span>: {now === 1 ? "1 abre" : `${now} abrem`} agora{later > 0 && `, ${later === 1 ? "1 espera" : `${later} esperam`} vaga`} ({central ? `${central.free} de ${central.limit} vagas livres` : "sem central pronta"})
                </li>
            ))}
        </Facts>
    )
}

/** Iniciar ou retomar a execução automática: quantas mesas abrem agora, o limite e o que ainda depende do dono. */
function StartEpicDialog({ resume, execution, nodes, onClose, onFailure }: { resume: boolean } & Pick<EpicExecutionDialogsProps, "execution" | "nodes" | "onClose" | "onFailure">) {
    const { start, resume: resumeRun } = useEpicExecutionMutations(execution.epicId)
    const mutation = resume ? resumeRun : start
    const { maxParallel, running, queued, eligible, flow } = execution
    // O que a pausa segura já está na fila e abre primeiro ao retomar.
    const held = execution.tasks.filter((task) => task.dispatch?.hold === "epic_paused").map((task) => task.taskId)
    const room = maxParallel === null ? undefined : Math.max(0, maxParallel - running - (queued - held.length))
    const projects = [...held, ...eligible].flatMap((id) => nodes.find((node) => node.task?.id === id)?.projectId ?? [])
    const rows = startForecast(projects, execution.centrals, room)
    const now = total(rows, "now")
    const later = total(rows, "later")
    const retained = retainedIds(execution).length
    return (
        <ConfirmDialog
            open
            onOpenChange={(open) => !open && onClose()}
            title={resume ? "Retomar a execução do épico?" : "Iniciar o épico?"}
            description="O Opex abre as mesas das entregas liberadas, na ordem recomendada, até o épico terminar ou você pausar."
            confirmLabel={resume ? "Retomar" : "Iniciar épico"}
            pending={mutation.isPending}
            onConfirm={() => mutation.mutate(undefined, { onSuccess: onClose, onError: (error) => onFailure(apiErrorMessage(error, "Não foi possível iniciar o épico")) })}
        >
            <Facts label="O que acontece">
                <li>
                    {now ? `${workbenches(now)} ${now === 1 ? "abre" : "abrem"} agora` : "Nenhuma mesa abre agora"}
                    {later > 0 && `; ${deliveries(later)} ${later === 1 ? "espera" : "esperam"} vaga`}.
                </li>
                <li>{maxParallel === null ? "Sem limite próprio: vale o limite de mesas de cada central." : `Até ${maxParallel} em paralelo neste épico, sem passar do limite de cada central.`}</li>
                {retained > 0 && <li>{retained === 1 ? "1 tarefa aprovada numa análise continua esperando" : `${retained} tarefas aprovadas em análises continuam esperando`} sua liberação: abra a tarefa no grafo e escolha Liberar para o automático.</li>}
                <li>Cada entrega libera as próximas só depois do merge na branch de destino.</li>
                <li>Você continua aprovando os planos, respondendo às perguntas{flow === "auto_pr" ? "" : ", testando as prévias"} e fazendo o merge dos PRs.</li>
            </Facts>
        </ConfirmDialog>
    )
}

function PauseEpicDialog({ execution, onClose, onFailure }: Pick<EpicExecutionDialogsProps, "execution" | "onClose" | "onFailure">) {
    const { pause } = useEpicExecutionMutations(execution.epicId)
    const [reason, setReason] = useState("")
    return (
        <ConfirmDialog
            open
            onOpenChange={(open) => !open && onClose()}
            title="Pausar o épico?"
            description="Nenhuma mesa nova abre sozinha até você retomar. As mesas em andamento continuam, e você ainda pode abrir mesas à mão."
            confirmLabel="Pausar"
            onConfirm={() => {
                // Resposta otimista: a barra já mostra a pausa; se falhar, ela volta com o aviso.
                pause.mutate(reason.trim() || null, { onError: (error) => onFailure(apiErrorMessage(error, "Não foi possível pausar o épico")) })
                onClose()
            }}
        >
            <Field id="epic-pause-reason" label="Motivo (opcional)">
                <Textarea id="epic-pause-reason" rows={2} maxLength={PAUSE_REASON_MAX} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Ex.: esperar a validação do cliente" />
            </Field>
        </ConfirmDialog>
    )
}

/** Iniciar as entregas escolhidas: vagas por central, quantas vão para a fila e o que impede as outras. */
function StartTasksDialog({ taskIds, execution, nodes, onClose, onDone, onFailure }: { taskIds: string[] } & Omit<EpicExecutionDialogsProps, "dialog">) {
    const { startTasks } = useEpicExecutionMutations(execution.epicId)
    const byTask = new Map(nodes.flatMap((node) => (node.task ? [[node.task.id, node] as const] : [])))
    // Enquanto o diálogo está aberto, uma entrega pode deixar de estar disponível.
    const chosen = startableIds(execution, nodes).filter((id) => taskIds.includes(id))
    const rows = startForecast(chosen.flatMap((id) => byTask.get(id)?.projectId ?? []), execution.centrals)
    const later = total(rows, "later")
    const impeded = execution.tasks.flatMap((task) => (task.ineligible && EXPLAINED.has(task.ineligible) && !chosen.includes(task.taskId) && byTask.has(task.taskId) ? [{ node: byTask.get(task.taskId)!, reason: task.ineligible }] : []))
    return (
        <ConfirmDialog
            open
            onOpenChange={(open) => !open && onClose()}
            title={chosen.length === 1 ? "Iniciar 1 entrega?" : `Iniciar ${chosen.length} entregas?`}
            description={`Cada mesa começa pelo plano, e nada muda no código antes de você aprovar.${later ? " As que não cabem agora vão para a fila da central e abrem quando houver vaga." : ""}`}
            items={chosen.flatMap((id) => (byTask.has(id) ? [`${byTask.get(id)!.label} ${byTask.get(id)!.title}`] : []))}
            confirmLabel={chosen.length ? "Iniciar" : "Nada para iniciar"}
            pending={startTasks.isPending}
            onConfirm={() => {
                if (!chosen.length) return onClose()
                startTasks.mutate(chosen, {
                    onSuccess: () => {
                        onDone()
                        onClose()
                    },
                    onError: (error) => onFailure(apiErrorMessage(error, "Não foi possível iniciar as entregas")),
                })
            }}
        >
            <div className="space-y-3">
                <Forecast rows={rows} nodes={nodes} />
                {chosen.length < taskIds.length && (
                    <p role="status" className="text-sm text-warning">
                        {deliveries(taskIds.length - chosen.length)} deixaram de estar disponíveis e ficaram de fora.
                    </p>
                )}
                {impeded.length > 0 && (
                    <details className="text-sm">
                        <summary className="cursor-pointer text-muted-foreground">Não podem começar agora ({impeded.length})</summary>
                        <ul className="mt-2 max-h-32 space-y-1 overflow-y-auto">
                            {impeded.map(({ node, reason }) => (
                                <li key={node.key} className="text-muted-foreground">
                                    <span className="font-mono text-xs font-semibold text-foreground">{node.label}</span> {reason === "blocked" && node.blockers.length ? `espera ${node.blockers.map((item) => item.label).join(", ")}` : INELIGIBLE_LABELS[reason].toLowerCase()}
                                </li>
                            ))}
                        </ul>
                    </details>
                )}
            </div>
        </ConfirmDialog>
    )
}

export function EpicExecutionDialogs({ dialog, ...props }: EpicExecutionDialogsProps) {
    if (dialog.type === "pause-epic") return <PauseEpicDialog {...props} />
    if (dialog.type === "start-tasks") return <StartTasksDialog taskIds={dialog.taskIds} {...props} />
    return <StartEpicDialog resume={dialog.type === "resume-epic"} {...props} />
}
