"use client"

import { motion } from "framer-motion"
import { Lightbulb } from "lucide-react"
import Link from "next/link"
import { EmptyState } from "@/components/feedback/EmptyState"
import { listContainer, listItem } from "@/components/motion/presets"
import { prognosticRunPath } from "../../constants"
import { formatDay } from "../../format"
import { approvalBlock } from "../../approval-block"
import type { RunDetailDto } from "../../types"
import { ProposalActions } from "../proposals/ProposalActions"
import { ProposalBadges, ProposalText } from "../proposals/ProposalText"

/** Propostas desta análise e a decisão do dono sobre cada uma. */
export function ProposalsTab({ run }: { run: RunDetailDto }) {
    const proposals = run.proposalsList
    if (proposals.length === 0) return <EmptyState icon={Lightbulb} title="Nenhuma proposta" description={run.report ? "Nenhum achado levou a uma proposta." : "As propostas aparecem quando a análise termina."} />
    const findings = new Map((run.report?.findings ?? []).map(({ id, title }) => [id, title]))
    return (
        <motion.ul variants={listContainer} initial="hidden" animate="visible" className="space-y-4">
            {proposals.map((proposal) => (
                <motion.li key={proposal.id} variants={listItem} className="space-y-4 rounded-xl border bg-card p-4 sm:p-5">
                    <header className="space-y-2">
                        <h3 className="break-words font-semibold">{proposal.title}</h3>
                        <ProposalBadges proposal={proposal} />
                    </header>
                    <ProposalText
                        proposal={proposal}
                        extra={[
                            { label: "Achados de origem", value: proposal.findings.map((id) => findings.get(id) ?? id).join("; ") },
                            ...(proposal.runId === run.id
                                ? []
                                : [
                                      {
                                          label: "Primeira vez",
                                          value: (
                                              <Link href={prognosticRunPath(proposal.runId, "propostas")} className="text-primary underline-offset-4 hover:underline">
                                                  Análise de {formatDay(proposal.createdAt)}
                                              </Link>
                                          ),
                                      },
                                  ]),
                        ]}
                    />
                    <ProposalActions proposal={proposal} blocked={approvalBlock(run.epic)} />
                </motion.li>
            ))}
        </motion.ul>
    )
}
