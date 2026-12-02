"use client"

import type { MouseEvent, ReactNode } from "react"
import { motion } from "framer-motion"
import { Check, Pencil, Trash2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

/** Dimensões de um card no skeleton das listas (mesma altura do card com nome e sublabel). */
export const ACTIVE_ITEM_ROW_SKELETON_CLASS = "h-[62px] w-full rounded-lg"

interface ActiveItemRowProps {
    label: string
    sublabel?: ReactNode
    /** Item em uso: selo "Em uso", destaque e card sem ação de ativar. */
    active: boolean
    /** Rótulo acessível do card clicável, com o nome do item (ex.: "Usar a conta Pessoal"). */
    activateLabel: string
    activateDisabled?: boolean
    /** `false`: o item não pode ser posto em uso (card sem o botão que cobre a linha). */
    activatable?: boolean
    onActivate: () => void
    /**
     * Lista com vários itens em uso (chaves de API, OPE-179): o card em uso também é clicável e o clique o
     * tira de uso. Sem ele (ex.: contas do OpenCode), o item em uso não tem ação no card.
     */
    onDeactivate?: () => void
    /** Rótulo acessível do card em uso quando `onDeactivate` existe (ex.: "Tirar a chave Pessoal de uso"). */
    deactivateLabel?: string
    /** Texto do selo do item ativo (padrão "Em uso"; ex.: "Selecionada" na importação de contas). */
    activeBadgeLabel?: string
    /** Sem ele, não há o botão de renomear. */
    onRename?: () => void
    /** Sem ele, não há o botão de remover. */
    onRemove?: () => void
    /** Selos ao lado do nome (ex.: o estado de uma versão). */
    badges?: ReactNode
    /** Ações extras antes de renomear (ex.: substituir o segredo). Aparecem no hover ou no foco do card. */
    actions?: ReactNode
    /**
     * Controle no canto direito da linha do nome, sempre visível (ex.: o checkbox "Renovar" da importação de contas):
     * acima do botão do card e sem repassar o clique a ele.
     */
    trailing?: ReactNode
    /** Conteúdo no lugar da linha (ex.: o `InlineRenameField` durante a edição). */
    editing?: ReactNode
    /** Avisos abaixo da linha e diálogos do item. */
    children?: ReactNode
    /** Conteúdo antes do nome, acima do botão do card (ex.: o puxador e a posição na rotação). */
    leading?: ReactNode
    /**
     * `div`: o card fica dentro de um `<li>` de quem o usa (lista reordenável do dnd-kit, contas do
     * OpenCode, OPE-224): o transform do arraste vai nesse invólucro e o Framer Motion anima só o card.
     */
    as?: "li" | "div"
    className?: string
}

const stop = (event: MouseEvent) => event.stopPropagation()

/**
 * Card de uma lista com itens em uso (contas dos providers do OpenCode, uma em uso; chaves de API dos
 * provedores de IA, várias em uso com `onDeactivate`). O selo "Em uso" fica à direita do nome, compacto, sem mudar a altura da linha do nome
 * (`h-5`). O card inteiro ativa o item: um `<button>` real cobre o card (Tab + Enter/Espaço nativos) e
 * as ações ficam numa camada acima dele, sem botão dentro de botão. As ações aparecem no hover ou no
 * foco do card (sempre visíveis em telas de toque) e continuam no DOM para o teclado.
 */
export function ActiveItemRow({ label, sublabel, active, activateLabel, activateDisabled, activatable = true, onActivate, onDeactivate, deactivateLabel, activeBadgeLabel = "Em uso", onRename, onRemove, badges, actions, trailing, editing, children, leading, as = "li", className }: ActiveItemRowProps) {
    const clickable = (!active || Boolean(onDeactivate)) && !editing && activatable
    const buttonLabel = active ? (deactivateLabel ?? activateLabel) : activateLabel
    const Item = as === "div" ? motion.div : motion.li
    return (
        <Item
            layout={as === "div" ? undefined : "position"}
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.18 }}
            aria-busy={clickable && activateDisabled ? true : undefined}
            data-active={active ? "true" : undefined}
            className={cn(
                "group relative rounded-lg border bg-card px-3.5 py-3 transition-colors",
                active ? "border-primary/60 bg-primary/5" : clickable && "hover:border-primary/40 hover:bg-accent/40 focus-within:border-primary/40",
                active && clickable && "hover:bg-primary/10",
                clickable && activateDisabled && "opacity-70",
                className,
            )}
        >
            {active ? <span className="absolute inset-y-2.5 left-0 w-0.5 rounded-full bg-primary" aria-hidden /> : null}
            {clickable ? (
                <button
                    type="button"
                    data-slot="item-activate"
                    aria-label={buttonLabel}
                    title={buttonLabel}
                    aria-pressed={onDeactivate ? active : undefined}
                    disabled={activateDisabled}
                    onClick={active ? onDeactivate : onActivate}
                    className="absolute inset-0 cursor-pointer rounded-[inherit] outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-progress"
                />
            ) : null}
            {editing ?? (
                <div className="pointer-events-none relative flex flex-wrap items-center gap-2">
                    {leading ? <span className="pointer-events-auto relative z-10 flex shrink-0 items-center">{leading}</span> : null}
                    <span className="min-w-0 flex-1">
                        <span data-slot="item-title" className="flex h-5 min-w-0 items-center gap-1.5">
                            <span className="truncate text-sm font-medium">{label}</span>
                            {active ? (
                                <motion.span key="active" className="flex shrink-0" initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ duration: 0.18 }}>
                                    <Badge className="h-4 gap-0.5 px-1.5 py-0 text-[10px] leading-none">
                                        <Check className="h-2.5 w-2.5" aria-hidden />
                                        {activeBadgeLabel}
                                    </Badge>
                                </motion.span>
                            ) : null}
                            {badges}
                        </span>
                        {sublabel ? <span className="block text-[11px] text-muted-foreground">{sublabel}</span> : null}
                    </span>
                    <div
                        data-slot="item-actions"
                        onClick={stop}
                        className="pointer-events-auto relative z-10 flex items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100"
                    >
                        {actions}
                        {onRename ? (
                            <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label={`Renomear ${label}`} title="Renomear" onClick={onRename}>
                                <Pencil className="h-4 w-4" aria-hidden />
                            </Button>
                        ) : null}
                        {onRemove ? (
                            <Button type="button" size="icon" variant="ghost" className="h-8 w-8 text-destructive hover:text-destructive" aria-label={`Remover ${label}`} title="Remover" onClick={onRemove}>
                                <Trash2 className="h-4 w-4" aria-hidden />
                            </Button>
                        ) : null}
                    </div>
                    {trailing ? (
                        <div data-slot="item-trailing" onClick={stop} className="pointer-events-auto relative z-10 flex shrink-0 items-center">
                            {trailing}
                        </div>
                    ) : null}
                </div>
            )}
            <div className="pointer-events-none relative">{children}</div>
        </Item>
    )
}
