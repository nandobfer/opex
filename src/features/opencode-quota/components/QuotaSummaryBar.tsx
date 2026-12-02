"use client"

import type { QuotaProviderDto, QuotaWindowDto } from "@nandobfer/integracoes/modules/integrations/ia/features/opencode-quota/types"
import type { QuotaAccountResolver } from "../hooks/useQuotaAccountLinks"
import { weeklyWindowFor } from "../logic"
import { QuotaAccountActivateButton } from "./QuotaAccountActivateButton"
import { QuotaWeeklyPercent } from "./QuotaWeeklyPercent"
import { QuotaWindowBar } from "./QuotaWindowBar"

interface QuotaSummaryBarProps {
    provider: QuotaProviderDto
    window: QuotaWindowDto
    now: number
    label?: string
    resolve: QuotaAccountResolver
}

/**
 * Linha-resumo de uma conta (card recolhido e provedor recolhido, OPE-234): o botão de ativar a conta
 * (quando ela casa com uma credencial do OpenCode) e o "│ 10%" da janela semanal da mesma conta.
 */
export function QuotaSummaryBar({ provider, window, now, label, resolve }: QuotaSummaryBarProps) {
    const link = resolve(provider, window.account)
    const weekly = weeklyWindowFor(provider, window)
    return (
        <QuotaWindowBar
            providerName={provider.name}
            window={window}
            now={now}
            label={label}
            labelAddon={link ? <QuotaAccountActivateButton link={link} /> : undefined}
            trailing={weekly ? <QuotaWeeklyPercent window={weekly} now={now} /> : undefined}
        />
    )
}
