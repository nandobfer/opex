"use client"

import { motion } from "framer-motion"
import { Lightbulb } from "lucide-react"
import Link from "next/link"
import { EmptyState } from "@/components/feedback/EmptyState"
import { listContainer, listItem } from "@/components/motion/presets"
import { Badge } from "@/components/ui/badge"
import { EFFORT_LABELS, PROPOSAL_TYPE_LABELS, prognosticRunPath } from "../../constants"
import { formatDay } from "../../format"
import type { RunDetailDto } from "../../types"
import { InfoList } from "../InfoList"

/** Propostas desta análise. Só leitura: aceitar ou descartar chega na próxima entrega do épico. */
export function ProposalsTab({ run }: { run: RunDetailDto }) {
    const proposals = run.proposalsList
    if (proposals.length === 0) return <EmptyState icon={Lightbulb} title="Nenhuma proposta" description={run.report ? "Nenhum achado levou a uma proposta." : "As propostas aparecem quando a análise termina."} />
    const findings = new Map((run.report?.findings ?? []).map(({ id, title }) => [id, title]))
    return (
        <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
                <Badge variant="outline">Em desenvolvimento</Badge> Aceitar ou descartar propostas ainda não está disponível. Nenhuma tarefa é criada a partir daqui.
            </p>
            <motion.ul variants={listContainer} initial="hidden" animate="visible" className="space-y-4">
                {proposals.map((proposal) => (
                    <motion.li key={proposal.id} variants={listItem} className="space-y-4 rounded-xl border bg-card p-4 sm:p-5">
                        <header className="space-y-2">
                            <h3 className="break-words font-semibold">{proposal.title}</h3>
                            <div className="flex flex-wrap gap-1.5">
                                <Badge variant="outline">{PROPOSAL_TYPE_LABELS[proposal.type]}</Badge>
                                <Badge variant="outline">{proposal.code ?? "Épico"}</Badge>
                                <Badge variant="outline">Esforço {EFFORT_LABELS[proposal.effort].toLowerCase()}</Badge>
                            </div>
                        </header>
                        <InfoList
                            items={[
                                { label: "Impacto", value: proposal.impact },
                                { label: "Risco", value: proposal.risk },
                                { label: "Resultado esperado", value: proposal.expectedResult },
                                { label: "Como reavaliar", value: proposal.reassessment },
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
                    </motion.li>
                ))}
            </motion.ul>
        </div>
    )
}
