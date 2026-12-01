"use client"

import { useEffect } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { Popover as PopoverPrimitive } from "radix-ui"
import { ChevronRight, Settings } from "lucide-react"
import { cn } from "@/lib/utils"
import { navGroupActive } from "../../navigation"
import type { NavGroupDef } from "../../types"
import { useHoverPopover } from "@/hooks/useHoverPopover"
import { SidebarItemSurface } from "./SidebarItemSurface"
import { SidebarHoverPanel } from "./SidebarHoverPanel"
import { SidebarPanelRowNavAction } from "./SidebarPanelRowAction"
import { SIDEBAR_FOCUS_RING, SIDEBAR_PANEL_LINK, SIDEBAR_PANEL_LINK_ACTIVE, SIDEBAR_PANEL_LINK_IDLE, SIDEBAR_PANEL_ROW, SIDEBAR_PANEL_ROW_LINK } from "./sidebar-styles"

export { NAV_GROUP_PANEL_COLLISION_PADDING, NAV_GROUP_PANEL_DRAWER_OFFSET, NAV_GROUP_PANEL_OFFSET } from "./SidebarHoverPanel"

interface SidebarNavGroupProps {
    group: NavGroupDef
    /** `href` do item ativo do menu inteiro (o gatilho fica ativo quando é um dos itens do grupo). */
    activeHref: string | null
    collapsed: boolean
    reduceMotion: boolean
    onNavigate?: () => void
}

/**
 * Grupo do menu (Agentes, Contábil, Configurações): um item na barra que abre um painel **à direita**,
 * fora da barra (portal, ancorado ao próprio gatilho e limitado à janela), com os itens do grupo. Na
 * gaveta do celular (expandida) o painel abre abaixo do gatilho, para caber em telas estreitas.
 * Abre ao passar o mouse (`useHoverPopover`) e também por clique, toque e teclado (Enter/Espaço
 * focam o primeiro link; setas percorrem; Esc fecha e devolve o foco ao gatilho). Item com `settings`
 * (Agentes, OPE-229) ganha, ao lado do link, o botão de configurações, alcançado pelo Tab.
 */
export function SidebarNavGroup({ group, activeHref, collapsed, reduceMotion, onNavigate }: SidebarNavGroupProps) {
    const pathname = usePathname()
    const { open, setOpen, toggle, triggerHandlers, panelHandlers, openedByHover } = useHoverPopover()
    const Icon = group.icon
    const active = navGroupActive(group, activeHref)

    useEffect(() => {
        setOpen(false)
    }, [pathname, setOpen])

    return (
        <li data-testid={`sidebar-group-${group.id}`}>
            <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
                <PopoverPrimitive.Trigger asChild>
                    <button
                        type="button"
                        aria-label={collapsed ? group.label : undefined}
                        className={cn("block w-full rounded-[4px]", SIDEBAR_FOCUS_RING)}
                        onClick={(event) => {
                            event.preventDefault()
                            toggle()
                        }}
                        {...triggerHandlers}
                    >
                        <SidebarItemSurface active={active || open} activeBar={active} collapsed={collapsed} reduceMotion={reduceMotion}>
                            <Icon className="h-5 w-5 shrink-0" aria-hidden />
                            {!collapsed && (
                                <>
                                    <span className="min-w-0 flex-1 truncate text-left">{group.label}</span>
                                    <ChevronRight className="h-4 w-4 shrink-0 opacity-60" aria-hidden />
                                </>
                            )}
                        </SidebarItemSurface>
                    </button>
                </PopoverPrimitive.Trigger>
                <SidebarHoverPanel
                    open={open}
                    label={group.label}
                    collapsed={collapsed}
                    reduceMotion={reduceMotion}
                    openedByHover={openedByHover}
                    panelHandlers={panelHandlers}
                    testId={`sidebar-group-panel-${group.id}`}
                >
                    <ul className="space-y-0.5">
                        {group.items.map((item) => {
                            const ItemIcon = item.icon
                            const current = item.href === activeHref
                            const settings = item.settings
                            const close = () => {
                                setOpen(false)
                                onNavigate?.()
                            }
                            const link = (
                                <Link
                                    href={item.href}
                                    aria-current={current ? "page" : undefined}
                                    onClick={close}
                                    className={cn(
                                        SIDEBAR_PANEL_LINK,
                                        settings && SIDEBAR_PANEL_ROW_LINK,
                                        current ? SIDEBAR_PANEL_LINK_ACTIVE : SIDEBAR_PANEL_LINK_IDLE,
                                        settings && "hover:bg-transparent",
                                        SIDEBAR_FOCUS_RING,
                                    )}
                                >
                                    <ItemIcon className="h-4 w-4 shrink-0" aria-hidden />
                                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                                </Link>
                            )
                            if (!settings) return <li key={item.href}>{link}</li>
                            return (
                                <li key={item.href} className={SIDEBAR_PANEL_ROW}>
                                    {link}
                                    <SidebarPanelRowNavAction icon={Settings} label={settings.label} href={settings.href} onNavigate={close} />
                                </li>
                            )
                        })}
                    </ul>
                </SidebarHoverPanel>
            </PopoverPrimitive.Root>
        </li>
    )
}
