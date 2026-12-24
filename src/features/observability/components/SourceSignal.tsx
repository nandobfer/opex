import type { ReactNode } from "react"
import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"
import { formatMoment } from "../format"
import type { SignalDto, SignalState } from "../types"

const SIGNALS: Record<SignalState, { label: string; dot: string }> = {
    ok: { label: "Em dia", dot: "bg-(--chart-positive-1)" },
    partial: { label: "Parcial", dot: "bg-(--chart-negative-3)" },
    missing: { label: "Não encontrado", dot: "bg-(--chart-negative-2)" },
    unavailable: { label: "Fora do ar", dot: "bg-(--chart-negative-1)" },
    unchecked: { label: "Não verificado", dot: "bg-muted-foreground" },
}

/** Situação de uma fonte, dentro de uma `<dl>`. */
export function SourceSignal({ name, signal, children }: { name: string; signal: Omit<SignalDto, "checkedAt"> & { checkedAt?: string | null }; children?: ReactNode }) {
    const { label, dot } = SIGNALS[signal.state]
    return (
        <div className="space-y-0.5">
            <dt className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">{name}</span>
                <Badge variant="outline" className="gap-1.5 whitespace-nowrap font-medium">
                    <span className={cn("h-1.5 w-1.5 rounded-full", dot)} aria-hidden /> {label}
                </Badge>
            </dt>
            <dd className="text-xs text-muted-foreground" title={signal.checkedAt ? `Verificado em ${formatMoment(signal.checkedAt)}` : undefined}>
                {signal.message}
                {children}
            </dd>
        </div>
    )
}
