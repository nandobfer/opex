"use client"

import { CheckCheck } from "lucide-react"
import { Button } from "@/components/ui/button"

/** "Selecionar todas (N)" e "Limpar seleção" da revisão do Importar (OPE-237); some quando nada é importável. */
export function ImportSelectionActions({ importable, selected, onSelectAll, onClearSelection, allLabel = "Selecionar todas" }: { importable: number; selected: number; onSelectAll: () => void; onClearSelection: () => void; allLabel?: string }) {
    if (importable === 0) return null
    return (
        <div className="flex gap-1">
            <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={onSelectAll} disabled={selected === importable}>
                <CheckCheck className="mr-1 h-3.5 w-3.5" aria-hidden />
                {allLabel} ({importable})
            </Button>
            <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={onClearSelection} disabled={selected === 0}>
                Limpar seleção
            </Button>
        </div>
    )
}
