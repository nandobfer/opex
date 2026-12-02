"use client"

import { useState } from "react"
import { motion } from "framer-motion"
import { CheckCheck, FastForward, RotateCcw, Send, ShieldCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button"
import { PENDING_REASON } from "@/features/agentic/workbench-action-items"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import type { WorkbenchAction } from "@/features/agentic/logic"
import type { WorkbenchDto } from "@/features/agentic/types"
import type { WorkbenchSentinelDto } from "../../types"
import { useSentinelWorkbenchAction, type SentinelAction } from "../../hooks/useSentinel"
import { currentPlanVersion, sentinelCanApply, sentinelCanRetriage } from "../../workbench-gate"
import { useSentinelNav } from "./SentinelNav"
import { SentinelProgress } from "./DecisionList"

type Confirm = "sentinel-approve" | "sentinel-replan" | "sentinel-skip" | null

const CONFIRM_COPY: Record<Exclude<Confirm, null>, { title: string; description: string; action: string }> = {
    "sentinel-approve": {
        title: "Aprovar os desvios e seguir?",
        description: 'Os desvios sem resposta ficam como "Manter a mudança" e não voltam a parar a mesa enquanto o trecho não mudar. A mesa segue para o Agente Adversário ou para a prévia/PR.',
        action: "Aprovar e seguir",
    },
    "sentinel-replan": {
        title: "Enviar as decisões ao planejador?",
        description: "As respostas viram uma nova versão do plano, que passa pela triagem do Agente Sentinela. Sem decisão nova, a implementação começa sozinha; depois o Sentinela confere os desvios de novo.",
        action: "Enviar ao planejador",
    },
    "sentinel-skip": {
        title: "Seguir sem o Agente Sentinela?",
        description: "A avaliação interrompida não é refeita: a mesa segue como se o Sentinela estivesse desligado nesta etapa.",
        action: "Seguir sem o Sentinela",
    },
}

/**
 * Decisões do Agente Sentinela na barra da mesa (OPE-232): em "Plano pronto", o progresso das decisões e
 * "Aplicar decisões e revisar o plano" (D7); em "Desvios para decidir", "Aprovar e seguir" e "Enviar decisões ao
 * planejador" (D10); "Seguir sem o Sentinela" quando a avaliação foi interrompida; e "Tentar a triagem novamente"
 * quando a triagem da versão vigente falhou e a mesa seguiu para Plano pronto (OPE-235).
 */
export function SentinelActions({ workbench, actions }: { workbench: WorkbenchDto; actions: readonly WorkbenchAction[] }) {
    const summary = workbench.sentinel
    const planVersion = currentPlanVersion(workbench.plans)
    const triage = summary?.triage && summary.triage.planVersion === planVersion && summary.triage.state === "done" && summary.triage.total > 0 ? summary.triage : null
    const review = summary?.review
    const showPlan = actions.includes("sentinel-apply") && Boolean(triage)
    const showDeviations = actions.includes("sentinel-approve") && Boolean(review)
    const showSkip = actions.includes("sentinel-skip")
    const showRetriage = actions.includes("sentinel-retriage") && sentinelCanRetriage(summary, planVersion)
    // Sem nada do Sentinela na etapa, a barra não muda e nenhum hook é chamado (a ação e a mutação ficam no corpo).
    if (!showPlan && !showDeviations && !showSkip && !showRetriage) return null
    return <SentinelActionsBody workbench={workbench} triage={showPlan ? (triage ?? null) : null} review={showDeviations ? (review ?? null) : null} skip={showSkip} retriage={showRetriage} />
}

function actionsTitle(state: { deviations: boolean; plan: boolean; retriage: boolean }): string {
    if (state.deviations) return "O Agente Sentinela encontrou desvios do plano aprovado"
    if (state.plan) return "Decisões do Agente Sentinela"
    if (state.retriage) return "A triagem do Agente Sentinela falhou nesta versão do plano"
    return "A avaliação do Agente Sentinela foi interrompida"
}

function SentinelActionsBody({ workbench, triage, review, skip, retriage }: { workbench: WorkbenchDto; triage: WorkbenchSentinelDto["triage"] | null; review: WorkbenchSentinelDto["review"] | null; skip: boolean; retriage: boolean }) {
    const mutation = useSentinelWorkbenchAction(workbench)
    const [confirm, setConfirm] = useState<Confirm>(null)
    const summary = workbench.sentinel
    const planVersion = currentPlanVersion(workbench.plans)
    const run = (action: SentinelAction) => mutation.mutate(action)
    const pending = mutation.isPending
    const showPlan = Boolean(triage)
    const showDeviations = Boolean(review)
    const showSkip = skip
    // F7: escolha feita num card de desvio e ainda não salva bloqueia as saídas (o servidor não a conhece).
    const unsaved = useSentinelNav()?.unsavedDeviations?.size ?? 0
    const unsavedTitle = unsaved ? `Salve ${unsaved === 1 ? "a decisão não salva" : `as ${unsaved} decisões não salvas`} nos cards de desvio` : undefined
    const canApply = sentinelCanApply(summary, planVersion)
    const hasFooter = showDeviations || retriage || showSkip
    return (
        <motion.div initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.18 }} className="space-y-2 rounded-lg border border-primary/30 bg-primary/5 p-3" data-testid="sentinel-actions">
            <div className="flex items-center justify-between gap-2">
                <p className="flex min-w-0 items-center gap-1.5 text-sm font-medium">
                    <ShieldCheck className="h-4 w-4 shrink-0 text-primary" aria-hidden />
                    {actionsTitle({ deviations: showDeviations, plan: showPlan, retriage })}
                </p>
                {/* OPE-245 (D6, 02/12/2026): "Aplicar decisões e revisar o plano" é ícone no canto, no desktop e no celular. */}
                {showPlan && (
                    <TooltipIconButton label="Aplicar decisões e revisar o plano" disabledReason={pending ? PENDING_REASON : canApply ? null : "Disponível quando todas estão respondidas e alguma muda o plano"} className="h-8 min-w-8 shrink-0 px-2" onClick={() => run({ action: "sentinel-apply" })}>
                        <Send aria-hidden />
                    </TooltipIconButton>
                )}
            </div>
            {showPlan && triage && <SentinelProgress done={triage.total - triage.pending} total={triage.total} label="decididas" />}
            {showDeviations && review && <SentinelProgress done={review.deviations - review.pending} total={review.deviations} label="decididos" />}
            {hasFooter && (
            <div className="flex flex-wrap justify-end gap-2">
                {showDeviations && review && (
                    <>
                        <Button type="button" size="sm" variant="outline" className="gap-1.5" disabled={pending || unsaved > 0 || review.pending > 0 || review.changed === 0} title={unsavedTitle ?? (review.pending > 0 ? "Responda todos os desvios" : review.changed === 0 ? 'Todos estão como "Manter": aprove e siga' : undefined)} onClick={() => setConfirm("sentinel-replan")}>
                            <Send className="h-3.5 w-3.5" aria-hidden /> Enviar decisões ao planejador
                        </Button>
                        <Button type="button" size="sm" className="gap-1.5" disabled={pending || unsaved > 0 || review.changed > 0} title={unsavedTitle ?? (review.changed > 0 ? 'Há desvios com outra decisão além de "Manter"' : undefined)} onClick={() => setConfirm("sentinel-approve")}>
                            <CheckCheck className="h-3.5 w-3.5" aria-hidden /> Aprovar e seguir
                        </Button>
                    </>
                )}
                {retriage && (
                    <Button type="button" size="sm" variant="outline" className="gap-1.5" disabled={pending} onClick={() => run({ action: "sentinel-retriage" })}>
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden /> Tentar a triagem novamente
                    </Button>
                )}
                {showSkip && (
                    <Button type="button" size="sm" variant="outline" className="gap-1.5" disabled={pending} onClick={() => setConfirm("sentinel-skip")}>
                        <FastForward className="h-3.5 w-3.5" aria-hidden /> Seguir sem o Sentinela
                    </Button>
                )}
            </div>
            )}
            <AlertDialog open={confirm !== null} onOpenChange={(open) => !open && setConfirm(null)}>
                <AlertDialogContent>
                    {confirm && (
                        <>
                            <AlertDialogHeader>
                                <AlertDialogTitle>{CONFIRM_COPY[confirm].title}</AlertDialogTitle>
                                <AlertDialogDescription>{CONFIRM_COPY[confirm].description}</AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                                <AlertDialogCancel>Cancelar</AlertDialogCancel>
                                <AlertDialogAction
                                    onClick={() => {
                                        run({ action: confirm })
                                        setConfirm(null)
                                    }}
                                >
                                    {CONFIRM_COPY[confirm].action}
                                </AlertDialogAction>
                            </AlertDialogFooter>
                        </>
                    )}
                </AlertDialogContent>
            </AlertDialog>
        </motion.div>
    )
}
