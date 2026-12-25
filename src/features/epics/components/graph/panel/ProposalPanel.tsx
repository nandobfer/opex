"use client"

import Link from "next/link"
import { ErrorState } from "@/components/feedback/ErrorState"
import { Button } from "@/components/ui/button"
import { useWithReturn } from "@/features/observability/hooks/useWithReturn"
import { FindingArticle } from "@/features/prognostic-agent/components/FindingArticle"
import { ProposalActions } from "@/features/prognostic-agent/components/proposals/ProposalActions"
import { ProposalBadges, ProposalText } from "@/features/prognostic-agent/components/proposals/ProposalText"
import { prognosticRunPath } from "@/features/prognostic-agent/constants"
import { useProposal } from "@/features/prognostic-agent/hooks/useProposals"
import type { ProposalDetailDto } from "@/features/prognostic-agent/types"
import { apiErrorMessage } from "@/lib/api"
import type { GraphProposalDto } from "../../../graph/types"
import { PanelSkeleton } from "./PanelFields"
import { PanelFrame, type PanelFrameProps } from "./PanelFrame"

interface ProposalPanelProps extends Pick<PanelFrameProps, "mobile" | "onClose"> {
    proposal: GraphProposalDto
    /** Por que o épico não aceita tarefas agora; `null` = aceita. */
    blocked: string | null
    onNavigate: (key: string) => void
    onApprove: (operationKey: string | null) => void
}

/** Texto vigente, evidências e decisão de uma proposta. */
export function ProposalPanel({ proposal, blocked, mobile, onNavigate, onApprove, onClose }: ProposalPanelProps) {
    const query = useProposal(proposal.id)
    return (
        <PanelFrame label="Proposta" title={proposal.title} mobile={mobile} onClose={onClose}>
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3 pb-3 pt-1">
                <h2 className="break-words text-base font-semibold leading-snug">{query.data?.title ?? proposal.title}</h2>
                {query.data ? (
                    <Content key={proposal.id} proposal={query.data} blocked={blocked} onAnalysis={() => onNavigate(proposal.analysisKey)} onApprove={onApprove} />
                ) : query.isError ? (
                    <ErrorState title="Não foi possível carregar a proposta" description={apiErrorMessage(query.error, "Tente novamente.")} onRetry={() => void query.refetch()} />
                ) : (
                    <PanelSkeleton />
                )}
            </div>
        </PanelFrame>
    )
}

function Content({ proposal, blocked, onAnalysis, onApprove }: { proposal: ProposalDetailDto; onAnalysis: () => void } & Pick<ProposalPanelProps, "blocked" | "onApprove">) {
    const withReturn = useWithReturn()
    return (
        <>
            <ProposalBadges proposal={proposal} />
            <ProposalActions proposal={proposal} blocked={blocked} onApprove={() => onApprove(proposal.status === "converting" ? proposal.operationKey : null)} />
            <ProposalText proposal={proposal} stacked />
            <section className="space-y-2">
                <h3 className="text-xs font-semibold text-muted-foreground">Achados de origem</h3>
                {proposal.evidence.map(({ finding, facts }) => (
                    <div key={finding.id} className="rounded-lg border p-3">
                        <FindingArticle finding={finding} facts={new Map(facts.map((fact) => [fact.id, fact]))} />
                    </div>
                ))}
            </section>
            <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="outline" onClick={onAnalysis}>
                    Ver a análise no grafo
                </Button>
                <Button asChild size="sm" variant="link">
                    <Link href={withReturn(prognosticRunPath(proposal.sourceRunId, "propostas"))}>Abrir o relatório</Link>
                </Button>
            </div>
        </>
    )
}
