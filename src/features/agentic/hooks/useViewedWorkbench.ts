"use client"

import { useEffect } from "react"
import { markViewedWorkbench } from "@/features/push/viewed-workbench"

/** Informa a mesa que está na tela: com a janela em foco, ela não gera notificação (OPE-286). */
export function useViewedWorkbench(workbenchId: string | null): void {
    useEffect(() => (workbenchId ? markViewedWorkbench(workbenchId) : undefined), [workbenchId])
}
