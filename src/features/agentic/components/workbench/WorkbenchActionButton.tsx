"use client"

import { CheckCheck, GitFork, Hammer, MessageSquareWarning, PlugZap, RefreshCw, RotateCcw, Square, X, type LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { TooltipIconButton } from "@/components/ui/tooltip-icon-button"
import type { ActionItemId, WorkbenchActionItem } from "../../workbench-action-items"
import { ReconnectButton } from "./ReconnectButton"

/** Ícone de cada botão da barra (desktop, dock e folha do celular). */
export const ACTION_ICONS: Partial<Record<ActionItemId, LucideIcon>> = {
    fork: GitFork,
    "revise-plan": MessageSquareWarning,
    "request-correction": MessageSquareWarning,
    "submit-pr-feedback": MessageSquareWarning,
    reopen: RotateCcw,
    implement: Hammer,
    approve: CheckCheck,
    reconnect: PlugZap,
    retry: RefreshCw,
    "cancel-wait": X,
    interrupt: Square,
}

/** Botão de ícone da barra: mesma altura dos botões `size="sm"`. */
export const ICON_BUTTON = "h-8 min-w-8 px-2"

/** Botões das etapas na linha do desktop (abaixo de `lg` a linha vira o dock do celular, OPE-166). */
export const ACTION_BUTTON = "gap-1.5"

/**
 * Um botão da linha de ações do desktop, a partir do descritor (`workbenchActionItems`). `popoverOpen` (definido)
 * = o botão abre um popover de formulário (OPE-245): leva `aria-haspopup`/`aria-expanded` e, disponível, o ícone
 * fica sem a dica de hover (o título do popover a substitui); bloqueado, a dica com o motivo volta.
 */
export function WorkbenchActionButton({ item, reconnecting, onSelect, popoverOpen }: { item: WorkbenchActionItem; reconnecting: boolean; onSelect: (item: WorkbenchActionItem) => void; popoverOpen?: boolean }) {
    const Icon = ACTION_ICONS[item.id] ?? MessageSquareWarning
    if (item.kind === "reconnect") return <ReconnectButton reconnecting={reconnecting} className={ACTION_BUTTON} onClick={() => onSelect(item)} />
    const popover = popoverOpen === undefined ? {} : { "aria-haspopup": "dialog" as const, "aria-expanded": popoverOpen }
    if (item.iconOnly && popoverOpen !== undefined && item.disabledReason === null)
        return (
            <Button type="button" variant="outline" className={`${ICON_BUTTON} [&_svg]:size-4`} aria-label={item.label} onClick={() => onSelect(item)} {...popover}>
                <Icon aria-hidden />
            </Button>
        )
    if (item.iconOnly)
        return (
            <TooltipIconButton label={item.label} tooltip={item.hint ?? item.label} disabledReason={item.disabledReason} className={ICON_BUTTON} onClick={() => onSelect(item)}>
                <Icon aria-hidden />
            </TooltipIconButton>
        )
    return (
        <Button
            type="button"
            variant={item.variant}
            size="sm"
            className={ACTION_BUTTON}
            disabled={item.disabledReason !== null}
            title={item.title ?? undefined}
            aria-label={item.ariaLabel ? item.label : undefined}
            data-ctrl-enter-submit={item.ctrlEnter || undefined}
            onClick={() => onSelect(item)}
            {...popover}
        >
            <Icon className="h-3.5 w-3.5" aria-hidden />
            {item.label}
        </Button>
    )
}
