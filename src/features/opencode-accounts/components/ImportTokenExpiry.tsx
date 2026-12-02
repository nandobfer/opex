"use client"

import { Clock } from "lucide-react"
import { cn } from "@/lib/utils"
import { formatTokenExpiry } from "../import-logic"
import type { OpencodeImportItemDto } from "../types"

interface ImportTokenExpiryProps {
    item: OpencodeImportItemDto
    now: number
}

/**
 * Linha das contas OAuth na revisão da importação: vencimento do token de acesso do arquivo e, quando a conta já existe,
 * o do OpenCode. O "Renovar" fica no canto superior direito do card (`ImportRenewCheckbox`).
 */
export function ImportTokenExpiry({ item, now }: ImportTokenExpiryProps) {
    if (item.method !== "oauth" || item.expiresAt === null) return null
    const file = formatTokenExpiry(item.expiresAt, now)
    const current = item.currentExpiresAt !== null ? formatTokenExpiry(item.currentExpiresAt, now) : null
    return (
        <p className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2 text-xs text-muted-foreground" data-slot="token-expiry">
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
    )
}
