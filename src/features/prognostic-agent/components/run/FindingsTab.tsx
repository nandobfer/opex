"use client"

import { motion } from "framer-motion"
import { SearchCheck } from "lucide-react"
import { EmptyState } from "@/components/feedback/EmptyState"
import { listContainer, listItem } from "@/components/motion/presets"
import { useAnchor } from "../../hooks/useAnchor"
import { findingAnchor } from "../../monitor/paths"
import type { RunDetailDto } from "../../types"
import { FindingArticle } from "../FindingArticle"

/** Achados da análise. */
export function FindingsTab({ run }: { run: RunDetailDto }) {
    useAnchor()
    const findings = run.report?.findings ?? []
    if (findings.length === 0)
        return <EmptyState icon={SearchCheck} title={run.report ? "Nenhum achado" : "Sem relatório"} description={run.report ? "Os dados do período não sustentaram problemas nem oportunidades." : (run.message ?? "Os achados aparecem quando a análise termina.")} />
    const facts = new Map(run.facts.map((fact) => [fact.id, fact]))
    const codes = new Map(run.scope.deliveries.map(({ taskId, code }) => [taskId, code]))
    return (
        <motion.ul variants={listContainer} initial="hidden" animate="visible" className="space-y-4">
            {findings.map((finding) => (
                <motion.li key={finding.id} id={findingAnchor(finding.id)} variants={listItem} className="scroll-mt-4 rounded-xl border bg-card p-4 sm:p-5">
                    <FindingArticle finding={finding} facts={facts} codes={codes} expired={run.expiredFacts} />
                </motion.li>
            ))}
        </motion.ul>
    )
}
