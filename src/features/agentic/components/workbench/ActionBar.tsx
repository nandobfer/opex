"use client"
import {approvalBlocked,labels} from '../../verification'

import { useState } from "react"
import { AnimatePresence } from "framer-motion"
import { PlugZap } from "lucide-react"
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
import { Separator } from "@/components/ui/separator"
import { useReplyFallback } from "@/components/agent-reply/ReplyTargetProvider"
import { insertQuote } from "@/lib/markdown/quote"
import { useSendWorkbenchLiveMessage, useWorkbenchAction, useWorkbenchReconnect } from "../../hooks/useAgentic"
import { useCompactWorkbench } from "../../hooks/useCompactWorkbench"
import { workbenchActions, type WorkbenchAction } from "../../logic"
import type { CentralDto, ForkDto, WorkbenchDto } from "../../types"
import { PENDING_TURN_LABELS } from "../../constants"
import { FEEDBACK, isFeedback, PENDING_REASON, workbenchActionItems, type FeedbackAction, type WorkbenchActionItem } from "../../workbench-action-items"
import { reconnectHintNotice, RECONNECT_HINT, workbenchNotices } from "../../workbench-notices"
import { useFieldAttachments, type FieldAttachments } from "../../hooks/useWorkbenchFiles"
import { appendQuoteToWorkbenchDraft, clearWorkbenchDraft, readWorkbenchDraft, useWorkbenchDraft, type WorkbenchDraftField } from "../../hooks/useWorkbenchDraft"
import { FeedbackComposer } from "./FeedbackComposer"
import { ForkComposer } from "./ForkComposer"
import { ImplementInfoField } from "./ImplementInfoField"
import { LiveMessageComposer } from "./LiveMessageComposer"
import { useAutoReconnect } from "../../hooks/useAutoReconnect"
import { PreviewSwitch, previewSwitchVisible } from "./PreviewSwitch"
import { ICON_BUTTON, WorkbenchActionButton } from "./WorkbenchActionButton"
import { WorkbenchModelSettings } from "./WorkbenchModelSettings"
import { hasActionPopover, WorkbenchActionPopover } from "./WorkbenchActionPopover"
import { StatusNoticeList } from "./WorkbenchStatusNotices"
import { WorkbenchMobileBar } from "./mobile/WorkbenchMobileBar"
import { AdversarialActions } from "@/features/adversarial-agent/components/workbench/AdversarialActions"
import { SentinelActions } from "@/features/sentinel-agent/components/workbench/SentinelActions"
import { currentPlanVersion, sentinelImplementBlockReason } from "@/features/sentinel-agent/workbench-gate"

/**
 * Botões da etapa atual. No desktop (`>= lg`) é a linha de botões: Implementar ("Informações adicionais") e os
 * feedbacks ao planejador abrem um popover no hover do botão (OPE-245, um aberto por vez); abaixo de `lg`
 * (OPE-166) vira o dock com a ação principal e a folha "Mais ações" (`WorkbenchMobileBar`), e os campos
 * continuam na mesa (D2). Os dois leem o mesmo descritor (`workbenchActionItems`) e o mesmo rascunho
 * (`useWorkbenchDraft`). `central` alimenta o "Excluir mesa" da folha do celular.
 */
export function ActionBar({ workbench, central = null, onForkOpened }: { workbench: WorkbenchDto; central?: CentralDto | null; onForkOpened?: (fork: ForkDto) => void }) {
    const compact = useCompactWorkbench()
    const mutation = useWorkbenchAction(workbench)
    const reconnect = useWorkbenchReconnect(workbench.id)
    const slotQueue = workbench.slotQueue
    const actions = workbenchActions(workbench.stage, workbench.runState, Boolean(workbench.previewUrl), Boolean(workbench.sessionId), Boolean(slotQueue), workbench.kind)
    const failed = workbench.runState === "failed" || workbench.runState === "interrupted"
    // Ciclo automático de reconexão: dispara quando a tela passa a oferecer Reconectar (e ao abrir
    // já nesse estado). Nunca depois de um Parar do usuário; um ciclo por episódio de queda.
    const autoReconnect = useAutoReconnect({
        eligible: actions.includes("reconnect") && failed && !workbench.stoppedByUser,
        episodeKey: `${workbench.id}:${workbench.turnStartedAt ?? workbench.startedAt}`,
        attempt: () => reconnect.mutateAsync().then((saved) => (saved.runState === "running" ? "attached" : (saved.reconnect?.outcome ?? null)), () => null),
    })
    // PR com mudanças sem comentário: o campo do PR já abre (no desktop, o popover do botão).
    const initialFeedback: FeedbackAction | null = workbench.stage === "changes_requested" && workbench.runState === "idle" ? "submit-pr-feedback" : null
    // Celular: campo de feedback aberto na mesa. Desktop: popover aberto (só um por vez).
    const [composer, setComposer] = useState<FeedbackAction | null>(initialFeedback)
    const [openPopover, setOpenPopover] = useState<WorkbenchDraftField | null>(initialFeedback)
    // Popover cuja ação saiu da etapa (avanço por tempo real, outra aba) ou de outra mesa é esquecido: não volta
    // aberto sozinho quando a etapa reaparece (ajuste de estado durante o render).
    const [popoverWorkbench, setPopoverWorkbench] = useState(workbench.id)
    if (popoverWorkbench !== workbench.id) {
        setPopoverWorkbench(workbench.id)
        setOpenPopover(null)
    } else if (openPopover !== null && !actions.includes(openPopover)) setOpenPopover(null)
    const implementDraft = useWorkbenchDraft(workbench.id, "implement")
    const composerDraft = useWorkbenchDraft(workbench.id, composer ?? "revise-plan")
    const [confirm, setConfirm] = useState<"interrupt" | "approve" | "cancel-wait" | null>(null)
    const [snapshot,setSnapshot]=useState(workbench.verification)
    const stale = workbench.verification?.status === 'stale'
    if (confirm === 'approve' && (stale || snapshot?.id !== workbench.verification?.id)) setConfirm(null)
    const force=confirm==='approve' && approvalBlocked(snapshot)
    const [forking, setForking] = useState(false)
    const [liveText, setLiveText] = useState("")
    const liveMessage = useSendWorkbenchLiveMessage(workbench.id)
    // Chat durante a execução: com o agente trabalhando (e a opção ligada), mensagens entram no turno atual.
    // A revisão do agente adversário não recebe mensagens: ele revisa sem interferência.
    const liveChat = workbench.liveChat && workbench.runState === "running" && !slotQueue && !workbench.deletionRequestedAt && workbench.stage !== "adversarial_review" && workbench.stage !== "plan_triage" && workbench.stage !== "sentinel_review"
    const pending = mutation.isPending
    const feedbackFiles = useFieldAttachments(`feedback:${workbench.id}`)
    const implementFiles = useFieldAttachments(`implement:${workbench.id}`)
    const liveFiles = useFieldAttachments(`live:${workbench.id}`)
    const run = (action: WorkbenchAction, body?: string, files?: FieldAttachments) =>
        mutation.mutate(
            { action, text: body, ...(files?.fileIds.length ? { fileIds: files.fileIds } : {}) },
            {
                onSuccess: () => {
                    setComposer(null)
                    setOpenPopover(null)
                    if (action === "implement" || isFeedback(action)) clearWorkbenchDraft(workbench.id, action)
                    files?.clearSent()
                },
            },
        )
    // Ao aprovar o plano, o usuário pode anexar informações adicionais ao prompt de implementação.
    const canImplement = actions.includes("implement")
    // Citação de linha da saída da IA sem campo aberto: no celular abre o primeiro feedback da etapa já com ela;
    // no desktop (D4) abre o popover do Implementar (ou, sem ele, o do primeiro feedback) com a citação.
    const feedbackAction = actions.find(isFeedback) ?? null
    const quoteTarget: WorkbenchDraftField | null = compact ? feedbackAction : canImplement ? "implement" : feedbackAction
    useReplyFallback(
        quoteTarget && !pending
            ? (quote) => {
                  setForking(false)
                  if (compact) {
                      const target = composer ?? (quoteTarget as FeedbackAction)
                      setComposer(target)
                      appendQuoteToWorkbenchDraft(workbench.id, target, quote)
                      return true
                  }
                  appendQuoteToWorkbenchDraft(workbench.id, quoteTarget, quote)
                  setOpenPopover(quoteTarget)
                  return true
              }
            : liveChat && !forking
              ? (quote) => {
                    setLiveText((current) => insertQuote(current, current.length, quote).value)
                    return true
                }
              : null,
    )

    const sentinelBlockReason = sentinelImplementBlockReason(workbench.sentinel, currentPlanVersion(workbench.plans))
    const items = workbenchActionItems({ actions, failed, pending,stale,blockedByCi:approvalBlocked(workbench.verification), prOpen: workbench.pr?.state === "open", deleting: Boolean(workbench.deletionRequestedAt), implementBlockReason: implementFiles.blockReason, plugin: workbench.kind === "plugin", sentinelBlockReason })
    const sentinelAvailable = actions.some((action) => action.startsWith("sentinel-"))
    const notices = workbenchNotices(workbench, { failed, reconnectNotice: autoReconnect.notice })
    const adversarialAvailable = actions.some((action) => action.startsWith("adversarial-"))
    // No desktop os campos vivem em popovers: só o fork esconde a linha de botões.
    const editing = (compact && Boolean(composer)) || forking
    const select = (item: WorkbenchActionItem) => {
        if (item.id === "fork") {
            setOpenPopover(null)
            return setForking(true)
        }
        if (item.id === "reconnect") return autoReconnect.retryNow()
        if (isFeedback(item.id)) return compact ? setComposer(item.id) : setOpenPopover(item.id)
        if (item.id === "implement") return run("implement", readWorkbenchDraft(workbench.id, "implement").trim() || undefined, implementFiles)
        if (item.id === "retry") return run("retry")
        if(item.id==='approve')setSnapshot(workbench.verification)
        if (item.id === "approve" || item.id === "interrupt" || item.id === "cancel-wait") setConfirm(item.id)
    }

    return (
        <div className="space-y-2 border-t p-3" data-ctrl-enter-scope>
            {!compact && <StatusNoticeList notices={notices} />}
            <AnimatePresence initial={false}>
                {/* Celular (D2): os campos continuam na mesa; no desktop eles vivem nos popovers dos botões. */}
                {compact && !editing && canImplement && <ImplementInfoField key="implement-info" value={implementDraft.value} onValueChange={implementDraft.setValue} attachments={implementFiles} collapsible />}
                {compact && composer && <FeedbackComposer key="composer" copy={FEEDBACK[composer]} value={composerDraft.value} onValueChange={composerDraft.setValue} attachments={feedbackFiles} pending={pending} rows={3} onCancel={() => setComposer(null)} onSubmit={(value) => run(composer, value, feedbackFiles)} />}
                {liveChat && !editing && (
                    <LiveMessageComposer
                        key="live-message"
                        id="workbench-live-message"
                        value={liveText}
                        onValueChange={setLiveText}
                        attachments={liveFiles}
                        pending={liveMessage.isPending}
                        compact={compact}
                        onSubmit={(value) =>
                            liveMessage.mutate(
                                { text: value, ...(liveFiles.fileIds.length ? { fileIds: liveFiles.fileIds } : {}) },
                                {
                                    onSuccess: () => {
                                        setLiveText("")
                                        liveFiles.clearSent()
                                    },
                                },
                            )
                        }
                    />
                )}
                {forking && !composer && (
                    <ForkComposer
                        key="fork-composer"
                        workbenchId={workbench.id}
                        onCancel={() => setForking(false)}
                        onOpened={(fork) => {
                            setForking(false)
                            onForkOpened?.(fork)
                        }}
                    />
                )}
            </AnimatePresence>

            {/* Agente Sentinela: decisões do plano, desvios e seguir sem ele (desktop e celular). */}
            {!editing && sentinelAvailable && <SentinelActions workbench={workbench} actions={actions} />}

            {compact ? (
                <WorkbenchMobileBar
                    workbench={workbench}
                    central={central}
                    items={items}
                    notices={!composer && actions.includes("reconnect") ? [...notices, reconnectHintNotice] : notices}
                    editing={editing}
                    reconnecting={autoReconnect.reconnecting}
                    adversarialBlocked={actions.includes("adversarial-fix")}
                    adversarialAvailable={adversarialAvailable}
                    rebuildAvailable={actions.includes("rebuild-preview")}
                    actionPending={pending}
                    onRebuild={() => run("rebuild-preview")}
                    onSelect={select}
                />
            ) : (
                <>
                    {/* Agente Adversário: decisões depois de um bloqueio ou de uma revisão que falhou. */}
                    {!editing && adversarialAvailable && <AdversarialActions workbench={workbench} />}
                    {!editing && (
                        <div className="flex flex-wrap items-center gap-2">
                            {/* Modelo da etapa atual e "Gerar prévia" (à esquerda); os botões ficam à direita. */}
                            <div className="mr-auto flex min-w-0 max-w-full items-center gap-3">
                                <WorkbenchModelSettings workbench={workbench} buttonClassName={ICON_BUTTON} />
                                {previewSwitchVisible(workbench.stage, workbench) && <Separator orientation="vertical" className="h-5" data-testid="workbench-actions-divider" />}
                                <PreviewSwitch workbench={workbench} rebuildAvailable={actions.includes("rebuild-preview")} actionPending={pending} onRebuild={() => run("rebuild-preview")} />
                            </div>
                            <div className="ml-auto flex min-w-0 flex-wrap justify-end gap-2">
                                {/* A prévia e o PR abrem pelos links do cabeçalho; "Gerar nova prévia" fica junto da chave. */}
                                {items.map((item) => {
                                    const id = item.id
                                    if (!hasActionPopover(id)) return <WorkbenchActionButton key={id} item={item} reconnecting={autoReconnect.reconnecting} onSelect={select} />
                                    const implement = id === "implement"
                                    return (
                                        <WorkbenchActionPopover
                                            key={id}
                                            item={{ ...item, id }}
                                            workbenchId={workbench.id}
                                            open={openPopover === id}
                                            onOpenChange={(next) => setOpenPopover((current) => (next ? id : current === id ? null : current))}
                                            reconnecting={autoReconnect.reconnecting}
                                            onSelect={select}
                                            attachments={implement ? implementFiles : feedbackFiles}
                                            pending={pending}
                                            implementOpenBlockReason={pending ? PENDING_REASON : sentinelBlockReason}
                                            onSubmit={(value) => (implement ? run("implement", value || undefined, implementFiles) : run(id, value, feedbackFiles))}
                                        />
                                    )
                                })}
                            </div>
                        </div>
                    )}
                    {actions.includes("reconnect") && (
                        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                            <PlugZap className="h-3.5 w-3.5" aria-hidden /> {RECONNECT_HINT}
                        </p>
                    )}
                </>
            )}

            <AlertDialog open={confirm !== null} onOpenChange={(open) => !open && setConfirm(null)}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>{force?'Aprovar sem as verificações concluídas?':confirm === "interrupt" ? "Parar o agente?" : confirm === "cancel-wait" ? "Cancelar a espera por vaga?" : workbench.kind === "plugin" ? "Aprovar a prévia do plugin?" : "Aprovar e abrir o PR?"}</AlertDialogTitle>
                        <AlertDialogDescription>
                            {confirm==='approve' && snapshot && snapshot.status!=='unavailable'?`Commit ${snapshot.sha.slice(0,7)} · ${labels[snapshot.status]}. ${snapshot.jobs.filter(j=>j.conclusion&&j.conclusion!=='success').map(j=>j.name).join(', ')} O CI do PR continuará normalmente. ${force?'Esta decisão ficará registrada na auditoria.':''}`:confirm === "interrupt"
                                ? "A etapa atual é interrompida no OpenCode. Depois você pode tentar de novo ou voltar ao planejamento."
                                : confirm === "cancel-wait"
                                  ? `"${slotQueue ? PENDING_TURN_LABELS[slotQueue.action] : ""}" não será executado e a mesa volta a aguardar sua ação nesta etapa.`
                                  : workbench.kind === "plugin"
                                    ? "O Opex roda os testes do plugin e, se passarem, consolida a versão como estável: as telas abertas trocam ao vivo. Sem PR, build nem deploy."
                                    : `O agente de PR vai validar, fazer commit e push da branch ${workbench.branch ?? ""} e ${workbench.pr?.state === "open" ? `atualizar o PR #${workbench.pr.number}` : "abrir o Pull Request"}.`}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Cancelar</AlertDialogCancel>
                        <AlertDialogAction
                            onClick={() => {
                                if(confirm==='approve' && snapshot && snapshot.status!=='unavailable')mutation.mutate({action:confirm,approval:{id:snapshot.id,sha:snapshot.sha,force}})
                                else if (confirm) run(confirm)
                                setConfirm(null)
                            }}
                        >
                            {force?'Aprovar mesmo assim':confirm === "interrupt" ? "Parar" : confirm === "cancel-wait" ? "Cancelar espera" : "Aprovar"}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </div>
    )
}
