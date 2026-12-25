"use client"

import { motion } from "framer-motion"
import { RefreshCcw } from "lucide-react"
import { EmptyState } from "@/components/feedback/EmptyState"
import { listContainer, listItem } from "@/components/motion/presets"
import { useAnchor } from "../../hooks/useAnchor"
import { findingAnchor } from "../../monitor/paths"
import type { RunDetailDto } from "../../types"
import { ComparisonArticle } from "../cycles/ComparisonArticle"

/** Correções publicadas que esta análise reavaliou. O resultado é calculado pelo Opex, sem IA. */
export function CorrectionsTab({ run: { comparisons } }: { run: RunDetailDto }) {
    useAnchor()
    if (comparisons.length === 0) return <EmptyState icon={RefreshCcw} title="Nenhuma correção reavaliada" description="Quando a tarefa de uma proposta é publicada, a análise seguinte compara o antes e o depois dela." />
    return (
        <motion.ul variants={listContainer} initial="hidden" animate="visible" className="space-y-4">
            {comparisons.map((comparison) => (
                <motion.li key={comparison.key} id={findingAnchor(comparison.key)} variants={listItem} className="scroll-mt-4 rounded-xl border bg-card p-4 sm:p-5">
                    <ComparisonArticle comparison={comparison} />
                </motion.li>
            ))}
        </motion.ul>
    )
}
