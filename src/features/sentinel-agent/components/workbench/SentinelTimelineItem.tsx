"use client"

import { ShieldCheck } from "lucide-react"
import { useWorkbenchSentinel } from "../../hooks/useSentinel"
import { DecisionListSkeleton } from "./DecisionList"
import { DeviationList } from "./DeviationList"
import { PlanDecisions } from "./PlanDecisions"
import { useSentinelNav } from "./SentinelNav"

/**
 * Cards do Agente Sentinela na Saída da IA (OPE-232, D2): as decisões depois do texto do plano e os desvios logo
 * após a implementação. Interativos enquanto a mesa aguarda; somente leitura depois. Fora da mesa (sem o
 * contexto), só o resumo.
 */
export function SentinelTimelineItem({ kind, id, planVersion, total, deviations }: { kind: "triage" | "review"; id: string; planVersion?: number; total?: number; deviations?: number }) {
    const nav = useSentinelNav()
    const workbench = nav?.workbench ?? null
    const query = useWorkbenchSentinel(workbench?.id ?? "", kind === "review" && Boolean(workbench))
    if (!workbench)
        return (
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
                <ShieldCheck className="h-3.5 w-3.5 text-primary" aria-hidden /> Agente Sentinela: {kind === "triage" ? `${total ?? 0} decisão(ões) no plano v${planVersion ?? "?"}` : `${deviations ?? 0} desvio(s)`}
            </p>
        )
    if (kind === "triage") return <PlanDecisions workbench={workbench} version={planVersion ?? 0} triageId={id} />
    if (query.isPending) return <DecisionListSkeleton />
    const reviews = query.data?.reviews ?? []
    const review = reviews.find((entry) => entry.id === id)
    if (!review) return null
    const interactive = workbench.stage === "sentinel_blocked" && workbench.runState !== "running" && !workbench.slotQueue && review.id === reviews.at(-1)?.id && review.outcome === "blocked"
    return <DeviationList workbenchId={workbench.id} review={review} interactive={interactive} />
}
