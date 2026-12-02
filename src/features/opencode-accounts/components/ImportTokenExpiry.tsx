"use client"

import type { MouseEvent } from "react"
import { Clock } from "lucide-react"
import { Switch } from "@/components/ui/switch"
import { cn } from "@/lib/utils"
import { OPENCODE_RENEW_HINT, OPENCODE_RENEW_UNAVAILABLE_HINT } from "../constants"
import { formatTokenExpiry } from "../import-logic"
import type { OpencodeImportItemDto } from "../types"

const stop = (event: MouseEvent) => event.stopPropagation()

interface ImportTokenExpiryProps {
    item: OpencodeImportItemDto
    label: string
    /** A conta pode ser marcada para importar (mostra o switch). */
    selectable: boolean
    renew: boolean
    onRenewChange: (on: boolean) => void
    now: number
}

/**
 * Linha das contas OAuth na revisão da importação: vencimento do token de acesso do arquivo (e o do OpenCode, quando a
 * conta já existe) e o switch "Renovar imediatamente", numa camada acima do botão do card (não marca nem desmarca).
 */
export function ImportTokenExpiry({ item, label, selectable, renew, onRenewChange, now }: ImportTokenExpiryProps) {
    if (item.method !== "oauth" || item.expiresAt === null) return null
    const file = formatTokenExpiry(item.expiresAt, now)
    const current = item.currentExpiresAt !== null ? formatTokenExpiry(item.currentExpiresAt, now) : null
    const showSwitch = selectable && item.expiresAt !== 0
    return (
        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5" data-slot="token-expiry">
            <p className="flex min-w-0 flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                <Clock className="h-3 w-3 shrink-0" aria-hidden />
                <span>
                    Token de acesso (arquivo): <span className={cn(file.expired && "text-destructive")}>{file.text}</span>
                </span>
                {current ? (
                    <span>
                        · No OpenCode: <span className={cn(current.expired && "text-destructive")}>{current.text}</span>
                    </span>
                ) : null}
            </p>
            {showSwitch ? (
                <span className="pointer-events-auto relative z-10 flex items-center gap-2 text-xs" onClick={stop} title={item.renewable ? OPENCODE_RENEW_HINT : OPENCODE_RENEW_UNAVAILABLE_HINT}>
                    <Switch
                        checked={renew}
                        disabled={!item.renewable}
                        aria-label={`Renovar imediatamente a conta ${label}`}
                        onCheckedChange={onRenewChange}
                    />
                    <span className={cn(!item.renewable && "text-muted-foreground")}>Renovar imediatamente</span>
                </span>
            ) : null}
        </div>
    )
}
