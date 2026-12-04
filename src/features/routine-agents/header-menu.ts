import { Copy, Download, MessageSquare, Pause, Play } from "lucide-react"
import type { ActionsMenuItem } from "@/components/ui/actions-menu"
import { CLONE_NAME_PENDING_REASON } from "./clone"

export interface RoutineHeaderMenuInput {
    /** Nome do agente (vazio enquanto é gerado: Clonar fica desligado). */
    name: string | null | undefined
    /** Estado de Pausar/Retomar (`null` para agente arquivado: sem o item). */
    pause: { paused: boolean; pending: boolean } | null
    chatDisabledReason: string | null
    runDisabledReason: string | null
    onClone: () => void
    onExport: () => void
    onTogglePause: () => void
    onChat: () => void
    onRun: () => void
}

/**
 * Itens do menu "⋯" da página do agente rotineiro (OPE-254), na ordem da linha de botões depois do Configurar:
 * Clonar, Exportar (OPE-257), Pausar/Retomar, Conversar e Executar agora. A ação desligada leva o motivo, que aparece no menu.
 */
export function routineHeaderMenuItems(input: RoutineHeaderMenuInput): ActionsMenuItem[] {
    const nameReason = input.name ? null : CLONE_NAME_PENDING_REASON
    return [
        { key: "clone", label: "Clonar", icon: Copy, onSelect: input.onClone, disabled: Boolean(nameReason), reason: nameReason },
        { key: "export", label: "Exportar", icon: Download, onSelect: input.onExport, disabled: Boolean(nameReason), reason: nameReason },
        ...(input.pause
            ? [{ key: "pause", label: input.pause.paused ? "Retomar" : "Pausar", icon: input.pause.paused ? Play : Pause, onSelect: input.onTogglePause, disabled: input.pause.pending }]
            : []),
        { key: "chat", label: "Conversar", icon: MessageSquare, onSelect: input.onChat, disabled: Boolean(input.chatDisabledReason), reason: input.chatDisabledReason },
        { key: "run", label: "Executar agora", icon: Play, onSelect: input.onRun, disabled: Boolean(input.runDisabledReason), reason: input.runDisabledReason },
    ]
}
