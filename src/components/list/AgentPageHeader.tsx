import type { ReactNode } from "react"
import Link from "next/link"
import { ArrowLeft, Settings2, type LucideIcon } from "lucide-react"
import { ActionsMenu, type ActionsMenuItem } from "@/components/ui/actions-menu"
import { Button } from "@/components/ui/button"
import { AGENT_HEADER_INLINE_ACTIONS, AGENT_HEADER_MENU_TITLE, AGENT_HEADER_MENU_TRIGGER, AGENT_HEADER_TITLE_COLUMN } from "@/components/list/agent-page-header-layout"
import { cn } from "@/lib/utils"

interface AgentPageHeaderProps {
    icon: LucideIcon
    title: string
    description: string
    /** Atalho "Configurar" (aba do agente em Integrações › Agentes). */
    settingsHref?: string
    /** "Configurar" sem navegar (ex.: abre o editor na própria página); vence o `settingsHref`. */
    onSettings?: () => void
    /** Ações extras à direita do "Configurar" (ex.: "Revisar PR"). */
    children?: ReactNode
    /**
     * As mesmas ações de `children` como itens de menu (OPE-254): com elas, a linha de botões só aparece quando
     * cabe na coluna do título; senão, um menu "⋯" traz Configurar e estes itens.
     */
    menuActions?: readonly ActionsMenuItem[]
    /** Seta de voltar antes do ícone (ex.: a página de um agente rotineiro volta para a lista, OPE-160). */
    backHref?: string
    /** Rótulo acessível da seta de voltar. */
    backLabel?: string
}

/** "Configurar" como primeiro item do menu: chama `onSettings` ou abre o `settingsHref`. */
function settingsItem(onSettings: (() => void) | undefined, settingsHref: string | undefined): ActionsMenuItem[] {
    if (onSettings) return [{ key: "settings", label: "Configurar", icon: Settings2, onSelect: onSettings }]
    if (settingsHref) return [{ key: "settings", label: "Configurar", icon: Settings2, href: settingsHref }]
    return []
}

/**
 * Cabeçalho das páginas dos agentes: ícone, título e, na mesma linha do título, "Configurar" e as ações
 * (sempre juntas, sem quebrar entre si); a descrição fica abaixo, na largura inteira. As ações têm
 * margem vertical negativa para a linha do título manter a altura do texto: a distância entre o título
 * e a descrição é a mesma com ou sem botões (OPE-130, D19). Com `menuActions` (OPE-254), quando a coluna do
 * título não comporta a linha de botões, ela dá lugar a um menu "⋯" com Configurar e as mesmas ações.
 */
export function AgentPageHeader({ icon: Icon, title, description, settingsHref, onSettings, children, menuActions, backHref, backLabel = "Voltar" }: AgentPageHeaderProps) {
    const settingsLabel = (
        <>
            <Settings2 className="h-4 w-4" aria-hidden /> Configurar
        </>
    )
    return (
        <header className="flex items-center gap-3">
            {backHref && (
                <Button asChild variant="ghost" size="icon" className="h-9 w-9 shrink-0 text-muted-foreground hover:text-foreground">
                    <Link href={backHref} aria-label={backLabel} title={backLabel} data-testid="agent-page-back">
                        <ArrowLeft className="h-5 w-5" aria-hidden />
                    </Link>
                </Button>
            )}
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary ring-1 ring-primary/30">
                <Icon className="h-5 w-5" aria-hidden />
            </span>
            <div className={menuActions ? AGENT_HEADER_TITLE_COLUMN : "min-w-0 flex-1"}>
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                    <h1 className={cn("min-w-0 text-lg font-semibold md:text-2xl", menuActions && AGENT_HEADER_MENU_TITLE)}>{title}</h1>
                    <div className={cn("-my-1 shrink-0 flex-nowrap items-center gap-2 md:-my-0.5", menuActions ? AGENT_HEADER_INLINE_ACTIONS : "flex")} data-testid="agent-page-actions">
                        {onSettings ? (
                            <Button type="button" variant="outline" size="sm" className="h-9 gap-1.5" onClick={onSettings}>
                                {settingsLabel}
                            </Button>
                        ) : settingsHref ? (
                            <Button asChild variant="outline" size="sm" className="h-9 gap-1.5">
                                <Link href={settingsHref}>{settingsLabel}</Link>
                            </Button>
                        ) : null}
                        {children}
                    </div>
                    {menuActions && (
                        <ActionsMenu
                            label={`Mais ações do ${title}`}
                            triggerVariant="outline"
                            triggerClassName={cn("-my-1 md:-my-0.5", AGENT_HEADER_MENU_TRIGGER)}
                            actions={[...settingsItem(onSettings, settingsHref), ...menuActions]}
                        />
                    )}
                </div>
                <p className="text-sm text-muted-foreground">{description}</p>
            </div>
        </header>
    )
}
