"use client"

import { useCallback, useMemo, useState } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { FileCode2, FileText } from "lucide-react"
import { ReplyTargetProvider } from "@/components/agent-reply/ReplyTargetProvider"
import { useTaskDetail } from "@/features/tasks/hooks/useTasks"
import { usePrWatchSchedule } from "../../hooks/useAgentic"
import { useWorkbenchBuilds } from "../../hooks/useBuilds"
import { useWorkbenchForks } from "../../hooks/useForks"
import { useWorkbenchStream } from "../../hooks/useWorkbenchStream"
import { useCompactWorkbench } from "../../hooks/useCompactWorkbench"
import { latestPrWatch, nextPrWatchAt } from "../../timeline"
import type { CentralDto, WorkbenchDto } from "../../types"
import { ActionBar } from "./ActionBar"
import { BuildLogView } from "./BuildLogView"
import { ForksDonePrompt } from "./ForksDonePrompt"
import { ForkView } from "./ForkView"
import { PendingRequests } from "./PendingRequests"
import { PlanView } from "./PlanView"
import { StageSteps } from "./StageSteps"
import { TaskTextView } from "./TaskTextView"
import { Timeline } from "./Timeline"
import { WorkbenchHeader } from "./WorkbenchHeader"
import { WorkbenchTabs, type WorkbenchTab } from "./WorkbenchTabs"
import { RefinementWorkbenchView } from "./RefinementWorkbenchView"
import { isRefinementStage } from "../../logic"
import { AdversarialRoundsView, AdversarialTabNavProvider, useAdversarialTab } from "@/features/adversarial-agent/components/workbench/AdversarialRoundsView"
import { ArchitectTab, useArchitectTab } from "@/features/architect-agent/components/workbench/ArchitectTab"
import { DeliveryGuideTab, useDeliveryGuideTab } from "@/features/delivery-guide/components/DeliveryGuideTab"
import { MentorLearningTab, useMentorLearningTab } from "@/features/adversarial-agent/components/workbench/MentorLearningTab"
import { PluginContribution } from "@/features/plugins/client/PluginContribution"
import { SentinelTab, useSentinelTab } from "@/features/sentinel-agent/components/workbench/SentinelTab"
import { SentinelNavProvider, type PlanTarget, type SentinelTarget } from "@/features/sentinel-agent/components/workbench/SentinelNav"
import { HumanReviewGate } from "@/features/sentinel-agent/components/workbench/HumanReviewGate"
import { useSentinelRealtime, useSentinelSummarySync } from "@/features/sentinel-agent/hooks/useSentinel"
import { isPluginTabId, usePluginSlotTabs, type PluginTabId } from "@/features/plugins/client/usePluginSlotTabs"

import {VerificationSummary,VerificationView} from './VerificationView'
type View = 'verification' | "description" | "spec" | "output" | "plan" | "sentinel" | "build" | "adversarial" | "architect" | "delivered" | "learning" | "forks" | PluginTabId

/**
 * Mesa de trabalho: cabeçalho, etapas, descrição e spec. da tarefa (só leitura), saída ao vivo (ou o
 * plano, as rodadas do agente adversário ou os forks), pedidos do agente e ações. A mesa abre na saída da IA. Cada linha da saída e do plano tem "Citar no campo de resposta" (`ReplyTargetProvider`).
 */
export function WorkbenchView({ workbench, central }: { workbench: WorkbenchDto; central: CentralDto }) {
    // Refinamento (OPE-137): a conversa é a do Agente Refinador (a mesma da aba da página da tarefa).
    return isRefinementStage(workbench.stage) ? <RefinementWorkbenchView workbench={workbench} central={central} /> : <WorkbenchMainView workbench={workbench} central={central} />
}

function WorkbenchMainView({ workbench, central }: { workbench: WorkbenchDto; central: CentralDto }) {
    const { timeline, connected } = useWorkbenchStream(workbench.id)
    const compact = useCompactWorkbench()
    const task = useTaskDetail(workbench.taskId)
    const [selected, setView] = useState<View>("output")
    const [forkId, setForkId] = useState<string | null>(null)
    const forks = useWorkbenchForks(workbench.id).data ?? []
    // Builds da prévia (etapa "Subindo a prévia"): a aba só aparece depois do primeiro (`null` = o mais recente).
    const buildCount = useWorkbenchBuilds(workbench.id).data?.length ?? 0
    const [buildId, setBuildId] = useState<string | null>(null)
    // Agente Adversário: aba com a saída final de cada rodada (`null` = a mais recente).
    const adversarialTab = useAdversarialTab(workbench)
    const [adversarialRound, setAdversarialRound] = useState<string | null>(null)
    // Agente Arquiteto: diagrama do plano aprovado (paralelo à mesa; não é etapa).
    const architectTab = useArchitectTab(workbench)
    // Guia da entrega (OPE-282): o que mudou, onde encontrar e como conferir. Nunca troca a aba em uso.
    const deliveryTab = useDeliveryGuideTab(workbench)
    // Agente Mentor (OPE-165): o aprendizado de cada conclusão da mesa.
    const learningTab = useMentorLearningTab(workbench.id)
    // Slot `workbench.panel` (OPE-172): abas dos plugins ativos.
    const pluginTabs = usePluginSlotTabs("workbench.panel")
    const pluginTab = pluginTabs.find((item) => item.id === selected) ?? null
    // Agente Sentinela (OPE-232): aba "Sentinela (N)" depois do plano, "Ver no plano" e a Revisão humana.
    const sentinelTab = useSentinelTab(workbench)
    // Tempo real na mesa inteira: os cards da Saída da IA e do plano decidem sem abrir a aba Sentinela (D2).
    useSentinelRealtime(sentinelTab.visible)
    useSentinelSummarySync(workbench)
    const [planTarget, setPlanTarget] = useState<PlanTarget | null>(null)
    const [sentinelTarget, setSentinelTarget] = useState<SentinelTarget | null>(null)
    const [unsavedDeviations, setUnsavedDeviations] = useState<ReadonlySet<string>>(() => new Set())
    const setUnsavedDeviation = useCallback((hunkId: string, unsaved: boolean) => {
        setUnsavedDeviations((current) => {
            if (current.has(hunkId) === unsaved) return current
            const next = new Set(current)
            if (unsaved) next.add(hunkId)
            else next.delete(hunkId)
            return next
        })
    }, [])
    const sentinelNav = useMemo(
        () => ({
            workbench,
            planTarget,
            unsavedDeviations,
            setUnsavedDeviation,
            openPlan: (target: Omit<PlanTarget, "nonce">) => {
                setPlanTarget({ ...target, nonce: Date.now() })
                setView("plan")
            },
            // "Ver no Sentinela" dos cards curtos da Saída da IA (OPE-249).
            sentinelTarget,
            openSentinel: (target: Omit<SentinelTarget, "nonce">) => {
                setSentinelTarget({ ...target, nonce: Date.now() })
                setView("sentinel")
            },
        }),
        [workbench, planTarget, sentinelTarget, unsavedDeviations, setUnsavedDeviation],
    )
    const showHumanReview = (workbench.stage === "preview" || workbench.stage === "pr_open") && Boolean(workbench.sentinel?.review)
    const openAdversarialRound = (reviewId: string) => {
        setAdversarialRound(reviewId)
        setView("adversarial")
    }
    const plans = workbench.plans
    // PR aberto e parado: a saída mostra quando o acompanhamento do PR verifica de novo.
    const watchingPr = workbench.stage === "pr_open" && workbench.runState !== "running"
    const schedule = usePrWatchSchedule(watchingPr).data
    const lastCheck = latestPrWatch(timeline.items)
    const prWatch = watchingPr && schedule ? { enabled: schedule.enabled, nextCheckAt: nextPrWatchAt(schedule.nextCheckAt, lastCheck?.nextCheckAt), checking: lastCheck?.outcome === null } : null
    // Sem forks (todos descartados) ou sem rodadas do adversário, a aba some e a visão volta para a saída.
    const view: View = (selected === "forks" && !forks.length) || (selected === "adversarial" && !adversarialTab.visible) || (selected === "architect" && !architectTab.visible) || (selected === "delivered" && !deliveryTab.visible) || (selected === "learning" && !learningTab.visible) || (selected === "sentinel" && !sentinelTab.visible) || (selected === "build" && !buildCount) || (isPluginTabId(selected) && !pluginTab) ? "output" : selected
    const tabs: WorkbenchTab<View>[] = [
        { id: "description", label: "Descrição" },
        { id: "spec", label: "Especificação" },
        { id: "output", label: "Saída da IA" },
        { id: "plan", label: plans.length ? `Plano v${plans.length}` : "Plano", disabled: !plans.length },
        { id: "sentinel", label: `Sentinela (${sentinelTab.count})`, hidden: !sentinelTab.visible },
        { id: "build", label: `Build (${buildCount})`, hidden: !buildCount },
        {id:'verification',label:'Verificações',hidden:!workbench.verification},
        { id: "adversarial", label: `Adversário (${adversarialTab.count})`, hidden: !adversarialTab.visible },
        { id: "architect", label: `Arquitetura (${architectTab.count})`, hidden: !architectTab.visible },
        { id: "delivered", label: deliveryTab.label, hidden: !deliveryTab.visible },
        { id: "learning", label: `Aprendizado (${learningTab.count})`, hidden: !learningTab.visible },
        { id: "forks", label: `Forks (${forks.length})`, hidden: !forks.length },
        ...pluginTabs.map((item) => ({ id: item.id, label: item.label })),
    ]

    return (
        <ReplyTargetProvider>
        <AdversarialTabNavProvider value={adversarialTab.visible ? openAdversarialRound : null}>
        <SentinelNavProvider value={sentinelNav}>
        <div className="flex min-h-0 flex-1 flex-col">
            <WorkbenchHeader workbench={workbench} central={central} connected={connected} />
            {workbench.verification && <VerificationSummary v={workbench.verification}/>}
            <StageSteps stage={workbench.stage} runState={workbench.runState} flow={workbench.agenticFlow} adversarial={workbench.adversarial} refinement={workbench.refinementPhase} kind={workbench.kind} />
            <WorkbenchTabs tabs={tabs} value={view} onChange={setView} label="Visão da mesa" indicatorId="workbench-view-tab" />
            <AnimatePresence mode="wait" initial={false}>
                <motion.div key={view} role="tabpanel" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }} className="flex min-h-0 flex-1 flex-col">
                    {view === "description" ? (
                        <TaskTextView query={task} field="description" emptyTitle="Sem descrição." emptyIcon={FileText} />
                    ) : view === "spec" ? (
                        <TaskTextView query={task} field="technicalSpec" emptyTitle="Sem especificação técnica." emptyIcon={FileCode2} />
                    ) : view === "output" ? (
                        <Timeline timeline={timeline} running={workbench.runState === "running"} prWatch={prWatch} />
                    ) : view === "plan" ? (
                        <PlanView plans={plans} workbench={workbench} />
                    ) : view === "sentinel" ? (
                        <SentinelTab workbench={workbench} />
                    ) : view==='verification' ? (
                        workbench.verification && <VerificationView id={workbench.id} v={workbench.verification} canRetry={(workbench.stage==='preview'||(workbench.stage==='building'&&workbench.runState==='failed'))&&!workbench.slotQueue}/>
                    ) : view === "build" ? (
                        <BuildLogView workbenchId={workbench.id} selectedId={buildId} onSelect={setBuildId} />
                    ) : view === "adversarial" ? (
                        <AdversarialRoundsView workbenchId={workbench.id} selectedId={adversarialRound} onSelect={setAdversarialRound} />
                    ) : view === "architect" ? (
                        <ArchitectTab workbench={workbench} />
                    ) : view === "delivered" ? (
                        <DeliveryGuideTab workbench={workbench} />
                    ) : view === "learning" ? (
                        <MentorLearningTab workbenchId={workbench.id} />
                    ) : pluginTab ? (
                        <div className="min-h-0 flex-1 overflow-y-auto p-4">
                            <PluginContribution key={pluginTab.entry.revision} entry={pluginTab.entry} kind="slots" exportName={pluginTab.slot.export} props={{ workbenchId: workbench.id, taskId: workbench.taskId ?? null }} />
                        </div>
                    ) : (
                        <ForkView workbench={workbench} forks={forks} selectedId={forkId} onSelect={setForkId} />
                    )}
                </motion.div>
            </AnimatePresence>
            {/* Celular (`< lg`, OPE-166): os pedidos ficam na folha "Pedidos do agente" do dock (ActionBar). */}
            {/* Revisão humana (OPE-249, P1): card curto de altura fixa, só na Saída da IA; a lista fica na aba Sentinela. */}
            {view === "output" && showHumanReview && <HumanReviewGate workbenchId={workbench.id} className="mx-3 mb-2" />}
            {view !== "forks" && !compact && <PendingRequests workbench={workbench} />}
            <ForksDonePrompt workbench={workbench} />
            {view !== "forks" && (
                <ActionBar
                    workbench={workbench}
                    central={central}
                    onForkOpened={(fork) => {
                        setForkId(fork.id)
                        setView("forks")
                    }}
                />
            )}
        </div>
        </SentinelNavProvider>
        </AdversarialTabNavProvider>
        </ReplyTargetProvider>
    )
}
