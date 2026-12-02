"use client"

import { AnimatedNumber } from "@/components/motion/AnimatedNumber"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import type { QuotaWindowDto } from "@nandobfer/integracoes/modules/integrations/ia/features/opencode-quota/types"
import { weeklyTooltipInfo } from "../logic"
import { QuotaWeeklyTooltipContent } from "./QuotaWeeklyTooltipContent"

const formatPercent = (value: number) => `${Math.round(value)}%`

/**
 * "│ 10%" depois do % da linha-resumo (OPE-234): uso da janela semanal, discreto e sem a cor do nível.
 * No hover e no foco abre o tooltip do app com o uso e o tempo até o reset (OPE-236); o portal do
 * tooltip escapa do `overflow` do painel e o relógio de 30 s (`now`) atualiza o conteúdo aberto.
 * A dica é só informativa e não recebe o cursor (`disableHoverableContent` + `pointer-events-none`): como o
 * portal fica fora do painel "Servidor e quota" aberto por hover, entrar nela tiraria o cursor do painel e o fecharia.
 */
export function QuotaWeeklyPercent({ window, now }: { window: QuotaWindowDto; now: number }) {
    const info = weeklyTooltipInfo(window, now)
    return (
        <TooltipProvider delayDuration={150} disableHoverableContent>
            <Tooltip>
                <TooltipTrigger asChild>
                    <button
                        type="button"
                        aria-label={info.ariaLabel}
                        data-quota-weekly={window.id}
                        className="flex shrink-0 cursor-default items-baseline gap-1.5 rounded-sm text-[10px] text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                        <span aria-hidden className="text-border">
                            │
                        </span>
                        <AnimatedNumber value={info.used} formatter={formatPercent} className="font-mono tabular-nums" />
                    </button>
                </TooltipTrigger>
                <TooltipContent side="top" aria-label={info.ariaLabel} className="pointer-events-none w-56 px-3 py-2 motion-reduce:animate-none">
                    <QuotaWeeklyTooltipContent windowId={window.id} info={info} />
                </TooltipContent>
            </Tooltip>
        </TooltipProvider>
    )
}
