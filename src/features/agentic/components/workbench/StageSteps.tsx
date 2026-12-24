"use client"

import { motion } from "framer-motion"
import { Check } from "lucide-react"
import { cn } from "@/lib/utils"
import type { TaskAgenticFlow } from "@/features/tasks/constants"
import { WORKBENCH_STEPS, type RunState, type WorkbenchStage } from "../../constants"

type Step = { id: string; label: string; stages: readonly WorkbenchStage[] }

/** Etapas do Agente Adversário: com ele aplicado à mesa (ou a mesa numa delas), viram um passo próprio depois da Implementação. */
const ADVERSARIAL_STAGES: readonly WorkbenchStage[] = ["adversarial_review", "adversarial_blocked"]

/** Etapas do refinamento na mesa (OPE-137): o passo "Refinamento" só aparece nas mesas que passaram por ele. */
const REFINEMENT_STAGES: readonly WorkbenchStage[] = ["refining", "spec_ready"]

/** Trilha de uma mesa Plugin (OPE-172): prévia ao vivo, testes do plugin e consolidação (sem PR). */
const PLUGIN_STEPS: readonly Step[] = WORKBENCH_STEPS.map((step): Step => {
    if (step.id === "preview") return { id: "preview", label: "Prévia ao vivo", stages: ["preview"] }
    if (step.id === "pr") return { id: "tests", label: "Testes do plugin", stages: ["fixing_ci"] }
    if (step.id === "done") return { id: "done", label: "Consolidada", stages: ["finishing", "done"] }
    return step
})

export function workbenchSteps(flow: TaskAgenticFlow, adversarial: boolean, refinement = false, kind: "repo" | "plugin" = "repo"): Step[] {
    const source: readonly Step[] = kind === "plugin" ? PLUGIN_STEPS : WORKBENCH_STEPS
    const base: Step[] = source.filter((step) => (kind === "plugin" || step.id !== "preview" || flow !== "auto_pr") && (step.id !== "refine" || refinement))
    if (!adversarial) return base
    return base.flatMap((step) =>
        step.id === "implement" ? [{ ...step, stages: step.stages.filter((stage) => !ADVERSARIAL_STAGES.includes(stage)) }, { id: "adversarial", label: "Revisão adversária", stages: ADVERSARIAL_STAGES }] : [step],
    )
}

/**
 * Passos da mesa (Plano → Implementação → Prévia → PR → Concluída) com o atual em destaque. No
 * fluxo **PR automático** a prévia não existe e o passo "Prévia" sai da trilha. `adversarial`: o
 * Agente Adversário se aplica à mesa (passo "Revisão adversária"). `refinement`: a mesa passou pelo
 * refinamento (passo "Refinamento" antes do Plano).
 */
export function StageSteps({ stage, runState, flow = "preview", adversarial = false, refinement = false, kind = "repo" }: { stage: WorkbenchStage; runState: RunState; flow?: TaskAgenticFlow; adversarial?: boolean; refinement?: boolean; kind?: "repo" | "plugin" }) {
    const steps = workbenchSteps(flow, adversarial || ADVERSARIAL_STAGES.includes(stage), refinement || REFINEMENT_STAGES.includes(stage), kind)
    const current = steps.findIndex((step) => step.stages.includes(stage))
    return (
        <>
            <CompactStageSteps steps={steps} current={current} stage={stage} runState={runState} />
            <ol className="flex items-center gap-1 overflow-x-auto border-b px-4 py-2.5 max-lg:hidden" aria-label="Etapas da mesa">
                {steps.map((step, index) => {
                    const done = index < current || stage === "done"
                    const active = index === current && stage !== "done"
                    return (
                        <li key={step.id} className="flex shrink-0 items-center gap-1" aria-current={active ? "step" : undefined}>
                            {index > 0 && <span className={cn("h-px w-5 sm:w-8", done || active ? "bg-primary" : "bg-border")} aria-hidden />}
                            <span className={cn("flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs", active ? "bg-primary/15 text-foreground" : done ? "text-muted-foreground" : "text-muted-foreground/60")}>
                                <span className={cn("relative flex h-4 w-4 items-center justify-center rounded-full border text-[10px]", done ? "border-primary bg-primary text-primary-foreground" : active ? (runState === "failed" ? "border-destructive" : "border-primary") : "border-border")}>
                                    {done ? <Check className="h-2.5 w-2.5" aria-hidden /> : index + 1}
                                    {active && runState === "running" && <motion.span className="absolute inset-0 rounded-full border border-primary" animate={{ scale: [1, 1.6], opacity: [0.8, 0] }} transition={{ repeat: Infinity, duration: 1.4 }} aria-hidden />}
                                </span>
                                {step.label}
                            </span>
                        </li>
                    )
                })}
            </ol>
        </>
    )
}

/** Posição da etapa atual na trilha (1-based) e o total; mesa concluída conta como o último passo. */
export function compactStepPosition(total: number, current: number, done: boolean): { position: number; progress: number } {
    const position = done ? total : Math.max(1, current + 1)
    return { position, progress: total ? position / total : 0 }
}

/** Etapa atual resumida, para quem tem só a etapa e o fluxo (cartão do grafo de épicos). */
export function stageProgress(stage: WorkbenchStage, flow: TaskAgenticFlow) {
    const steps = workbenchSteps(flow, ADVERSARIAL_STAGES.includes(stage), REFINEMENT_STAGES.includes(stage))
    const current = steps.findIndex((step) => step.stages.includes(stage))
    return { total: steps.length, label: (steps[current] ?? steps.at(-1))!.label, ...compactStepPosition(steps.length, current, stage === "done") }
}

/**
 * Celular (`< lg`, OPE-166): uma linha só com "Etapa N de M · Nome" e a barra de progresso, em vez da
 * trilha inteira (que rolava na horizontal e escondia a etapa atual).
 */
function CompactStageSteps({ steps, current, stage, runState }: { steps: Step[]; current: number; stage: WorkbenchStage; runState: RunState }) {
    const done = stage === "done"
    const { position, progress } = compactStepPosition(steps.length, current, done)
    const step = done ? steps.at(-1) : steps[current]
    return (
        <div className="flex items-center gap-3 border-b px-3 py-1.5 lg:hidden" role="group" aria-label="Etapa da mesa" data-testid="compact-stage-steps">
            <p className="shrink-0 text-xs text-muted-foreground">
                Etapa {position} de {steps.length}
                {step && (
                    <>
                        {" · "}
                        <span className={cn("font-medium", runState === "failed" && !done ? "text-destructive" : "text-foreground")}>{step.label}</span>
                    </>
                )}
            </p>
            <div className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-border" aria-hidden>
                <motion.div className="h-full rounded-full bg-primary" initial={false} animate={{ width: `${Math.round(progress * 100)}%` }} transition={{ duration: 0.25, ease: "easeOut" }} />
            </div>
        </div>
    )
}
