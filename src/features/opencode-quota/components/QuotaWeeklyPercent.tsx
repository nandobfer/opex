"use client"

import { AnimatedNumber } from "@/components/motion/AnimatedNumber"
import type { QuotaWindowDto } from "@nandobfer/integracoes/modules/integrations/ia/features/opencode-quota/types"

const formatPercent = (value: number) => `${Math.round(value)}%`

/** "│ 10%" depois do % da linha-resumo (OPE-234): uso da janela semanal, discreto e sem a cor do nível. */
export function QuotaWeeklyPercent({ window }: { window: QuotaWindowDto }) {
    const used = window.usedPercent ?? 0
    return (
        <span className="flex shrink-0 items-baseline gap-1.5 text-[10px] text-muted-foreground" data-quota-weekly={window.id} title={`Semanal: ${used}% usado`}>
            <span aria-hidden className="text-border">
                │
            </span>
            <span className="sr-only">Semanal:</span>
            <AnimatedNumber value={used} formatter={formatPercent} className="font-mono tabular-nums" />
        </span>
    )
}
