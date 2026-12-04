"use client"

import { useState } from "react"
import { Copy } from "lucide-react"
import { Button } from "@/components/ui/button"
import { CLONE_NAME_PENDING_REASON } from "../../clone"
import type { RoutineAgentDto } from "../../types"
import { RoutineCloneDialog } from "./RoutineCloneDialog"

/** "Clonar" (OPE-252): botão + diálogo, desativado enquanto o nome do original é gerado (D4). */
export function RoutineCloneButton({
    agent,
    onOpen,
    onCloned,
    variant = "outline",
    size = "default",
    open: controlledOpen,
    onOpenChange,
}: {
    agent: RoutineAgentDto
    onOpen?: (clone: RoutineAgentDto) => void
    onCloned?: (clone: RoutineAgentDto) => void
    variant?: "outline" | "ghost"
    size?: "default" | "sm"
    /** Diálogo controlado de fora (ex.: aberto também pelo menu do cabeçalho, OPE-254). */
    open?: boolean
    onOpenChange?: (open: boolean) => void
}) {
    const [innerOpen, setInnerOpen] = useState(false)
    const open = controlledOpen ?? innerOpen
    const setOpen = onOpenChange ?? setInnerOpen
    const disabledReason = agent.name ? null : CLONE_NAME_PENDING_REASON
    return (
        <>
            <Button type="button" variant={variant} size={size} className="gap-1.5" disabled={Boolean(disabledReason)} title={disabledReason ?? undefined} onClick={() => setOpen(true)}>
                <Copy className="h-4 w-4" aria-hidden /> Clonar
            </Button>
            <RoutineCloneDialog agent={agent} open={open} onClose={() => setOpen(false)} onOpen={onOpen} onCloned={onCloned} />
        </>
    )
}
