"use client"

import { AnimatePresence, motion } from "framer-motion"
import { GitCompareArrows } from "lucide-react"
import { Button } from "@/components/ui/button"
import { listItem } from "@/components/motion/presets"
import { DIVERGENCE_ACTIONS } from "../../divergences"
import type { ReconcileEpicInput } from "../../schemas"
import type { EpicDivergenceDto } from "../../types"

/** Diferenças entre o Opex e o GitHub: nada é apagado nem recriado sozinho, o dono escolhe o lado que vale. */
export function EpicDivergences({ divergences, pending, onReconcile }: { divergences: readonly EpicDivergenceDto[]; pending: boolean; onReconcile: (input: ReconcileEpicInput) => void }) {
    if (!divergences.length) return null
    return (
        <section className="space-y-2 rounded-md border border-warning/40 bg-warning/10 p-3" aria-label="Divergências com o GitHub">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-warning">
                <GitCompareArrows className="h-4 w-4" aria-hidden /> Diferente do GitHub
            </h3>
            <ul className="space-y-2">
                <AnimatePresence initial={false}>
                    {divergences.map((item) => {
                        const actions = DIVERGENCE_ACTIONS[item.divergence]
                        return (
                            <motion.li key={item.key} variants={listItem} initial="hidden" animate="visible" exit="exit" className="flex flex-col gap-2 text-xs sm:flex-row sm:items-center">
                                <span className="min-w-0 flex-1">
                                    <span className="font-mono font-semibold">{item.label}</span> {item.message}
                                </span>
                                <span className="flex shrink-0 flex-wrap gap-2">
                                    <Button type="button" size="sm" variant="outline" className="h-8" disabled={pending} onClick={() => onReconcile({ key: item.key, side: "opex" })}>
                                        {actions.opex}
                                    </Button>
                                    <Button type="button" size="sm" variant="outline" className="h-8" disabled={pending} onClick={() => onReconcile({ key: item.key, side: "github" })}>
                                        {actions.github}
                                    </Button>
                                </span>
                            </motion.li>
                        )
                    })}
                </AnimatePresence>
            </ul>
        </section>
    )
}
