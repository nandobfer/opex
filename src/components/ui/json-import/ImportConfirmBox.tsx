"use client"

import type { ReactNode } from "react"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"

/** Aviso do que a importação grava e a confirmação explícita ("Entendo que…") antes de liberar o Importar (OPE-237). */
export function ImportConfirmBox({ id, notice, label, checked, onCheckedChange, disabled }: { id: string; notice: ReactNode; label: string; checked: boolean; onCheckedChange: (checked: boolean) => void; disabled: boolean }) {
    return (
        <div className="space-y-2 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2.5">
            <p className="text-xs text-muted-foreground">{notice}</p>
            <div className="flex items-center gap-2">
                <Checkbox id={id} checked={checked} onCheckedChange={(value) => onCheckedChange(value === true)} disabled={disabled} />
                <Label htmlFor={id} className="text-sm">
                    {label}
                </Label>
            </div>
        </div>
    )
}
