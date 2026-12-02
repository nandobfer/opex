"use client"

import { useRef, useState } from "react"
import { CheckCheck } from "lucide-react"
import { AnimatedNumber } from "@/components/motion/AnimatedNumber"
import { Button } from "@/components/ui/button"
import { VirtualStack } from "@/components/list/VirtualStack"
import { Skeleton } from "@/components/ui/skeleton"
import { ACTIVE_ITEM_ROW_SKELETON_CLASS } from "@/components/list/ActiveItemRow"
import type { ImportSummary } from "../import-logic"
import type { OpencodeImportItemDto } from "../types"
import { ImportAccountCard } from "./ImportAccountCard"

/** Lista rolável dentro do diálogo (o mesmo contêiner no skeleton). */
const LIST_CLASS = "max-h-[50vh] overflow-y-auto pr-1"
const CARD_ESTIMATE = 84

interface ImportReviewStepProps {
    items: readonly OpencodeImportItemDto[]
    selected: ReadonlySet<number>
    renew: ReadonlySet<number>
    /** Falhas da última tentativa, pelo id da conta no arquivo. */
    failures: ReadonlyMap<string, string>
    summary: ImportSummary
    onToggle: (key: number) => void
    onRenewChange: (key: number, on: boolean) => void
    onSelectAll: () => void
    onClearSelection: () => void
}

function SummaryChip({ value, label, className }: { value: number; label: string; className?: string }) {
    return (
        <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs ${className ?? ""}`}>
            <AnimatedNumber value={value} className="font-mono font-semibold tabular-nums" />
            {label}
        </span>
    )
}

/** Resumo do topo: quantas de cada situação e quantas estão marcadas para importar. */
export function ImportSummaryBar({ summary }: { summary: ImportSummary }) {
    return (
        <div className="flex flex-wrap gap-2" aria-live="polite" data-testid="import-summary">
            <SummaryChip value={summary.selected} label={summary.selected === 1 ? "selecionada" : "selecionadas"} className="border-primary bg-primary/10 text-primary" />
            <SummaryChip value={summary.new} label={summary.new === 1 ? "nova" : "novas"} className="border-primary/50 text-primary" />
            <SummaryChip value={summary.update} label={summary.update === 1 ? "atualiza" : "atualizam"} className="border-primary/30" />
            <SummaryChip value={summary.unchanged} label="sem alteração" className="text-muted-foreground" />
            {summary.blocked > 0 ? <SummaryChip value={summary.blocked} label={summary.blocked === 1 ? "não importável" : "não importáveis"} className="border-destructive/50 text-destructive" /> : null}
        </div>
    )
}

/**
 * Etapa 2 do Importar: o resumo, Selecionar todas / Limpar seleção e um card por conta (todas começam desmarcadas;
 * clicar no card marca). Virtualizada acima de 50.
 */
export function ImportReviewStep({ items, selected, renew, failures, summary, onToggle, onRenewChange, onSelectAll, onClearSelection }: ImportReviewStepProps) {
    const scrollRef = useRef<HTMLDivElement>(null)
    // Instante de referência dos vencimentos: o da abertura da revisão.
    const [now] = useState(() => Date.now())
    const importable = summary.new + summary.update
    return (
        <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <ImportSummaryBar summary={summary} />
                {importable > 0 ? (
                    <div className="flex gap-1">
                        <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={onSelectAll} disabled={summary.selected === importable}>
                            <CheckCheck className="mr-1 h-3.5 w-3.5" aria-hidden />
                            Selecionar todas ({importable})
                        </Button>
                        <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={onClearSelection} disabled={summary.selected === 0}>
                            Limpar seleção
                        </Button>
                    </div>
                ) : null}
            </div>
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
                                <ImportAccountCard
                                    item={item}
                                    selected={selected.has(item.key)}
                                    renew={renew.has(item.key)}
                                    failure={selected.has(item.key) ? (failures.get(item.id) ?? null) : null}
                                    onToggle={() => onToggle(item.key)}
                                    onRenewChange={(on) => onRenewChange(item.key, on)}
                                    now={now}
                                />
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
