"use client"

import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { cn } from "@/lib/utils"
import { OPENCODE_RENEW_HINT, OPENCODE_RENEW_UNAVAILABLE_HINT } from "../constants"
import type { OpencodeImportItemDto } from "../types"

interface ImportRenewCheckboxProps {
    item: OpencodeImportItemDto
    label: string
    checked: boolean
    onCheckedChange: (on: boolean) => void
}

/** Só conta importável, OAuth e que expira pode ser renovada; sem refresh token aparece desabilitada. */
export const showsRenewCheckbox = (item: Pick<OpencodeImportItemDto, "method" | "expiresAt">, selectable: boolean) => selectable && item.method === "oauth" && item.expiresAt !== null && item.expiresAt !== 0

/**
 * Checkbox "Renovar" no canto superior direito do card da importação (`trailing` do `ActiveItemRow`): marcado, a conta
 * tem o token renovado na importação, pelo RPC `refresh` do opencode-multiaccount.
 */
export function ImportRenewCheckbox({ item, label, checked, onCheckedChange }: ImportRenewCheckboxProps) {
    const id = `opencode-import-renew-${item.key}`
    return (
        <span className={cn("flex items-center gap-1.5", !item.renewable && "opacity-60")} title={item.renewable ? OPENCODE_RENEW_HINT : OPENCODE_RENEW_UNAVAILABLE_HINT}>
            <Checkbox id={id} checked={checked} disabled={!item.renewable} aria-label={`Renovar imediatamente a conta ${label}`} onCheckedChange={onCheckedChange} />
            <Label htmlFor={id} className={cn("text-xs font-normal", item.renewable ? "cursor-pointer" : "cursor-not-allowed text-muted-foreground")}>
                Renovar
            </Label>
        </span>
    )
}
