"use client"

import type { ReactNode } from "react"
import { Loader2, Save, Undo2 } from "lucide-react"
import { Button } from "@/components/ui/button"

interface SaveBarProps {
    canUndo: boolean
    canSave: boolean
    pending: boolean
    onUndo: () => void
    onSave: () => void
    children?: ReactNode
}

export const SaveBar = ({ canUndo, canSave, pending, onUndo, onSave, children }: SaveBarProps) => (
    <div className="flex flex-wrap justify-end gap-2 border-t pt-6">
        {children}
        <Button type="button" variant="outline" disabled={!canUndo || pending} onClick={onUndo}>
            <Undo2 aria-hidden /> Desfazer
        </Button>
        <Button type="button" data-ctrl-enter-submit disabled={!canSave || pending} onClick={onSave}>
            {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Save aria-hidden />} Salvar
        </Button>
    </div>
)
