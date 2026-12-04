"use client"

import { AnimatedNumber } from "@/components/motion/AnimatedNumber"

export interface ImportSummaryChipSpec {
    key: string
    value: number
    label: string
    className?: string
    /** Some quando o valor é zero (ex.: "não importáveis"). */
    hideWhenZero?: boolean
}

export function ImportSummaryChip({ value, label, className }: { value: number; label: string; className?: string }) {
    return (
        <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs ${className ?? ""}`}>
            <AnimatedNumber value={value} className="font-mono font-semibold tabular-nums" />
            {label}
        </span>
    )
}

/** Classes dos chips padrão da revisão do Importar (OPE-237): selecionados, novos e o que não pode ser importado. */
export const IMPORT_CHIP_CLASSES = {
    selected: "border-primary bg-primary/10 text-primary",
    new: "border-primary/50 text-primary",
    secondary: "border-primary/30",
    muted: "text-muted-foreground",
    blocked: "border-destructive/50 text-destructive",
} as const

/** Resumo do topo da revisão do Importar: quantos itens de cada situação e quantos estão marcados. */
export function ImportSummaryBar({ chips }: { chips: readonly ImportSummaryChipSpec[] }) {
    return (
        <div className="flex flex-wrap gap-2" aria-live="polite" data-testid="import-summary">
            {chips
                .filter((chip) => !(chip.hideWhenZero && chip.value === 0))
                .map((chip) => (
                    <ImportSummaryChip key={chip.key} value={chip.value} label={chip.label} className={chip.className} />
                ))}
        </div>
    )
}
