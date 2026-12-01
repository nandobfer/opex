"use client"

import { useEffect, type RefObject } from "react"
import { animate, useReducedMotion } from "framer-motion"
import type { WorkbenchDto } from "@/features/agentic/types"
import { useWorkbenchSentinel } from "../../hooks/useSentinel"
import { DecisionList, DecisionListSkeleton } from "./DecisionList"
import { findPlanElement, useSentinelNav } from "./SentinelNav"

/**
 * Decisões do Agente Sentinela no fim de uma versão do plano (OPE-232, D2): na aba do plano e na Saída da IA.
 * Só a triagem vigente da versão atual, com a mesa em "Plano pronto", é interativa.
 */
export function PlanDecisions({ workbench, version, triageId }: { workbench: Pick<WorkbenchDto, "id" | "stage" | "runState" | "slotQueue" | "plans" | "sentinel">; version: number; triageId?: string }) {
    const query = useWorkbenchSentinel(workbench.id, Boolean(workbench.sentinel?.applies || workbench.sentinel?.triage))
    if (!workbench.sentinel?.applies && !workbench.sentinel?.triage) return null
    if (query.isPending) return <DecisionListSkeleton />
    const triages = query.data?.triages ?? []
    const triage = triageId ? triages.find((entry) => entry.id === triageId) : triages.filter((entry) => entry.planVersion === version).at(-1)
    if (!triage) return null
    const latest = triages.at(-1)
    const interactive = workbench.stage === "plan_review" && workbench.runState !== "running" && !workbench.slotQueue && version === workbench.plans.length && triage.id === latest?.id && triage.outcome !== "applied"
    return <DecisionList workbenchId={workbench.id} triage={triage} interactive={interactive} compact />
}

/** Rola até o trecho pedido por "Ver no plano" e o destaca (Framer Motion; sem animação com movimento reduzido). */
export function usePlanTargetScroll(container: RefObject<HTMLElement | null>, version: number): void {
    const nav = useSentinelNav()
    const reduced = useReducedMotion()
    const target = nav?.planTarget
    useEffect(() => {
        if (!target || target.version !== version || !container.current) return
        const frame = requestAnimationFrame(() => {
            const element = container.current ? findPlanElement(container.current, target.start, target.end) : null
            if (!element) return
            element.scrollIntoView({ block: "center", behavior: reduced ? "auto" : "smooth" })
            element.setAttribute("data-sentinel-highlight", "true")
            if (!reduced) void animate(element, { backgroundColor: ["color-mix(in oklab, var(--primary) 25%, transparent)", "color-mix(in oklab, var(--primary) 0%, transparent)"] }, { duration: 1.6 })
            setTimeout(() => element.removeAttribute("data-sentinel-highlight"), 1600)
        })
        return () => cancelAnimationFrame(frame)
    }, [target, version, container, reduced])
}
