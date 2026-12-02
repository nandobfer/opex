"use client"

import { UsageBar } from "@/components/metrics/UsageBar"
import type { WeeklyTooltipInfo } from "../logic"
import { WEEKLY_WINDOW_LABEL } from "../logic"

/** Conteúdo do tooltip do % semanal (OPE-236): a barra "Semanal" com a cor do nível e quando ela reinicia. */
export function QuotaWeeklyTooltipContent({ windowId, info }: { windowId: string; info: WeeklyTooltipInfo }) {
    return (
        <div className="space-y-1.5" data-quota-weekly-tooltip={windowId}>
            <UsageBar label={WEEKLY_WINDOW_LABEL} percent={info.used} ariaLabel={info.ariaLabel} detail={info.resetIn} dataAttributes={{ "data-quota-weekly-bar": windowId }} />
            {info.resetIn && info.resetAt && (
                <p className="text-[10px] text-muted-foreground" data-quota-weekly-reset>
                    Reinicia em {info.resetIn} · {info.resetAt}
                </p>
            )}
        </div>
    )
}
