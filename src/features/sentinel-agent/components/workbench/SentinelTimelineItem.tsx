"use client"

import { ShieldCheck } from "lucide-react"
import { useWorkbenchSentinel } from "../../hooks/useSentinel"
import { PlanDecisions } from "./PlanDecisions"
import { useSentinelNav } from "./SentinelNav"
import { DeviationSummaryCard } from "./SentinelSummaryCard"

/**
 * Agente Sentinela na Saída da IA (OPE-232, D2): as decisões depois do texto do plano, interativas enquanto a mesa
 * aguarda (OPE-249, P2: não mudou). Os desvios viraram só o card curto de resumo com "Ver no Sentinela" (OPE-249,
 * dono em 03/12/2026): a lista, em linguagem natural, fica só na aba Sentinela. Fora da mesa (sem o contexto), só a
 * linha de resumo.
 */
export function SentinelTimelineItem({ kind, id, planVersion, total, deviations, running = false }: { kind: "triage" | "review"; id: string; planVersion?: number; total?: number; deviations?: number; running?: boolean }) {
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
    if (query.isPending) return <DeviationSummaryCard review={null} round={null} />
    const reviews = query.data?.reviews ?? []
    const index = reviews.findIndex((entry) => entry.id === id)
    // Rodada em andamento que a consulta em cache ainda não tem (o evento ao vivo chega antes da releitura): card em
    // carregamento, nunca vazio (OPE-249).
    if (index < 0) return running ? <DeviationSummaryCard review={null} round={null} /> : null
    return <DeviationSummaryCard review={reviews[index]!} round={index + 1} />
}
