import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

export interface InfoItem {
    label: string
    value: ReactNode
}

/** Pares de rótulo e valor em duas colunas. */
export const InfoList = ({ items, className }: { items: readonly InfoItem[]; className?: string }) => (
    <dl className={cn("grid gap-x-4 gap-y-3 sm:grid-cols-2", className)}>
        {items.map(({ label, value }) => (
            <div key={label} className="min-w-0">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="break-words text-sm">{value}</dd>
            </div>
        ))}
    </dl>
)
