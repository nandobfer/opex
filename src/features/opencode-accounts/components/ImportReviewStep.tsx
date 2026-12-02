"use client"

import { useRef } from "react"
import { AnimatedNumber } from "@/components/motion/AnimatedNumber"
import { VirtualStack } from "@/components/list/VirtualStack"
import { Skeleton } from "@/components/ui/skeleton"
import { ACTIVE_ITEM_ROW_SKELETON_CLASS } from "@/components/list/ActiveItemRow"
import type { ImportSummary } from "../import-logic"
import type { OpencodeImportItemDto } from "../types"
import { ImportAccountCard } from "./ImportAccountCard"

/** Lista rolável dentro do diálogo (o mesmo contêiner no skeleton). */
const LIST_CLASS = "max-h-[50vh] overflow-y-auto pr-1"
const CARD_ESTIMATE = 78

interface ImportReviewStepProps {
    items: readonly OpencodeImportItemDto[]
    removed: ReadonlySet<number>
    /** Falhas da última tentativa, pelo id da conta no arquivo. */
    failures: ReadonlyMap<string, string>
    summary: ImportSummary
    onToggle: (key: number) => void
}

function SummaryChip({ value, label, className }: { value: number; label: string; className?: string }) {
    return (
        <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs ${className ?? ""}`}>
            <AnimatedNumber value={value} className="font-mono font-semibold tabular-nums" />
            {label}
        </span>
    )
}

/** Resumo do topo: quantas de cada situação, sem as removidas. */
export function ImportSummaryBar({ summary }: { summary: ImportSummary }) {
    return (
        <div className="flex flex-wrap gap-2" aria-live="polite" data-testid="import-summary">
            <SummaryChip value={summary.new} label={summary.new === 1 ? "nova" : "novas"} className="border-primary/50 text-primary" />
            <SummaryChip value={summary.update} label={summary.update === 1 ? "atualiza" : "atualizam"} className="border-primary/30" />
            <SummaryChip value={summary.unchanged} label="sem alteração" className="text-muted-foreground" />
            {summary.blocked > 0 ? <SummaryChip value={summary.blocked} label={summary.blocked === 1 ? "não importável" : "não importáveis"} className="border-destructive/50 text-destructive" /> : null}
            {summary.removed > 0 ? <SummaryChip value={summary.removed} label={summary.removed === 1 ? "removida" : "removidas"} className="text-muted-foreground" /> : null}
        </div>
    )
}

/** Etapa 2 do Importar: o resumo e um card por conta, com Remover da importação / Desfazer (virtualizada acima de 50). */
export function ImportReviewStep({ items, removed, failures, summary, onToggle }: ImportReviewStepProps) {
    const scrollRef = useRef<HTMLDivElement>(null)
    return (
        <div className="space-y-3">
            <ImportSummaryBar summary={summary} />
            <div ref={scrollRef} className={LIST_CLASS} role="list" aria-label="Contas do arquivo">
                <VirtualStack
                    count={items.length}
                    scrollRef={scrollRef}
                    estimateSize={CARD_ESTIMATE}
                    getKey={(index) => String(items[index]?.key ?? index)}
                    renderItem={(index) => {
                        const item = items[index]
                        if (!item) return null
                        return (
                            <div role="listitem" className="pb-2">
                                <ImportAccountCard item={item} removed={removed.has(item.key)} failure={removed.has(item.key) ? null : (failures.get(item.id) ?? null)} onToggle={() => onToggle(item.key)} />
                            </div>
                        )
                    }}
                />
            </div>
        </div>
    )
}

/** Skeleton da revisão enquanto o servidor compara as contas: o resumo e três cards. */
export function ImportReviewSkeleton() {
    return (
        <div className="space-y-3" aria-busy="true" data-testid="import-review-skeleton">
            <div className="flex gap-2">
                <Skeleton className="h-6 w-20 rounded-full" />
                <Skeleton className="h-6 w-24 rounded-full" />
                <Skeleton className="h-6 w-28 rounded-full" />
            </div>
            <div className={LIST_CLASS}>
                {Array.from({ length: 3 }, (_, index) => (
                    <div key={index} className="pb-2">
                        <Skeleton className={ACTIVE_ITEM_ROW_SKELETON_CLASS} />
                    </div>
                ))}
            </div>
        </div>
    )
}
