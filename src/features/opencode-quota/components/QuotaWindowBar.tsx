"use client"

import type { ReactNode } from "react"
import { format } from "date-fns"
import { ptBR } from "date-fns/locale"
import { UsageBar } from "@/components/metrics/UsageBar"
import { USAGE_LEVEL_CLASSES } from "@/components/metrics/usage-level"
import { formatResetIn } from "@nandobfer/integracoes/modules/integrations/ia/features/opencode-quota/logic"
import type { QuotaLevel, QuotaWindowDto } from "@nandobfer/integracoes/modules/integrations/ia/features/opencode-quota/types"

/** Cores por faixa de uso (tokens do tema; as mesmas da `UsageBar`). */
export const QUOTA_LEVEL_CLASSES: Readonly<Record<QuotaLevel, { bar: string; text: string }>> = USAGE_LEVEL_CLASSES

interface QuotaWindowBarProps {
    providerName: string
    window: QuotaWindowDto
    now: number
    /** Substitui o rótulo da janela (ex.: "Anthropic · 5h" nas barras-resumo). */
    label?: string
    /** Antes do rótulo (botão de ativar a conta, OPE-234). */
    leading?: ReactNode
    /** Depois do % (o "│ 10%" semanal das linhas-resumo, OPE-234). */
    trailing?: ReactNode
}

/** Uma janela da quota: rótulo, % usado animado, barra colorida pelo consumo e o tempo até o reset (`UsageBar`). */
export function QuotaWindowBar({ providerName, window, now, label: labelOverride, leading, trailing }: QuotaWindowBarProps) {
    const resetIn = window.resetAt ? formatResetIn(window.resetAt, now) : null
    const text = labelOverride ?? window.label
    const resetTitle = window.resetAt ? `Reinicia em ${format(new Date(window.resetAt), "dd/MM 'às' HH:mm", { locale: ptBR })}` : undefined

    if (window.usedPercent === null) {
        return (
            <div className="group flex items-center justify-between gap-2 text-[11px]" data-quota-window={window.id}>
                <span className="flex min-w-0 items-center gap-1">
                    {leading}
                    <span className="truncate text-muted-foreground">{text}</span>
                </span>
                <span className="flex shrink-0 items-baseline gap-1.5">
                    <span className="font-mono text-foreground">{window.value}</span>
                    {trailing}
                </span>
            </div>
        )
    }

    const used = window.usedPercent
    const label = `${labelOverride ?? `${providerName} ${window.label}`}: ${used}% usado${resetIn ? `, reinicia em ${resetIn}` : ""}`
    const bar = <UsageBar label={text} percent={used} ariaLabel={label} detail={resetIn} detailTitle={resetTitle} dataAttributes={{ "data-quota-window": window.id }} leading={leading} trailing={trailing} />

    return leading ? <div className="group">{bar}</div> : bar
}
