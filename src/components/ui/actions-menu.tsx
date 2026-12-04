"use client"

import Link from "next/link"
import { MoreHorizontal, type LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"

export interface ActionsMenuItem {
    key: string
    label: string
    icon: LucideIcon
    /** Ação ao escolher; sem ela, o item é o link de `href`. */
    onSelect?: () => void
    href?: string
    disabled?: boolean
    /** Por que está desligado (aparece abaixo do rótulo: sem toque não há dica). */
    reason?: string | null
    /** Ação destrutiva: depois de um separador, em vermelho. */
    destructive?: boolean
    /** Começa um grupo novo (separador antes). */
    group?: boolean
}

interface ActionsMenuProps {
    actions: readonly ActionsMenuItem[]
    /** Nome acessível do gatilho (ex.: "Mais ações de Loja"). */
    label: string
    disabled?: boolean
    triggerVariant?: "ghost" | "outline"
    triggerClassName?: string
}

/**
 * Menu "⋯" de ações (extraído do card de ambiente na OPE-254): ícone + rótulo, o motivo abaixo quando a ação
 * está desligada, grupos e as destrutivas por último. Usado pelos ambientes e pelo cabeçalho das páginas de agente.
 */
export function ActionsMenu({ actions, label, disabled, triggerVariant = "ghost", triggerClassName }: ActionsMenuProps) {
    const regular = actions.filter((action) => !action.destructive)
    const destructive = actions.filter((action) => action.destructive)
    const item = ({ key, label: text, icon: Icon, onSelect, href, disabled: off, reason, destructive: danger }: ActionsMenuItem) => {
        const body = (
            <>
                <Icon className="mr-2 h-4 w-4 shrink-0" aria-hidden />
                <span className="flex min-w-0 flex-col">
                    <span>{text}</span>
                    {off && reason ? <span className="text-[11px] text-muted-foreground">{reason}</span> : null}
                </span>
            </>
        )
        const className = danger ? "text-destructive focus:text-destructive" : undefined
        if (href && !onSelect && !off)
            return (
                <DropdownMenuItem key={key} asChild className={className}>
                    <Link href={href}>{body}</Link>
                </DropdownMenuItem>
            )
        return (
            <DropdownMenuItem key={key} disabled={off} className={className} onSelect={onSelect}>
                {body}
            </DropdownMenuItem>
        )
    }
    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <Button type="button" variant={triggerVariant} size="icon" className={cn("h-8 w-8", triggerClassName)} aria-label={label} title="Mais ações" disabled={disabled || actions.length === 0}>
                    <MoreHorizontal className="h-4 w-4" aria-hidden />
                </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
                {regular.map((action, index) => (
                    <div key={action.key}>
                        {action.group && index > 0 ? <DropdownMenuSeparator /> : null}
                        {item(action)}
                    </div>
                ))}
                {destructive.length ? (
                    <>
                        {regular.length ? <DropdownMenuSeparator /> : null}
                        {destructive.map(item)}
                    </>
                ) : null}
            </DropdownMenuContent>
        </DropdownMenu>
    )
}
