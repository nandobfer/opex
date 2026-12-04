"use client"

import { ActionsMenu, type ActionsMenuItem } from "@/components/ui/actions-menu"

export type EnvironmentMenuAction = ActionsMenuItem & { onSelect: () => void }

/** Menu "⋯" das ações do card de ambiente (dono e portal). */
export function EnvironmentActionsMenu({ name, actions, disabled }: { name: string; actions: readonly EnvironmentMenuAction[]; disabled?: boolean }) {
    return <ActionsMenu label={`Mais ações de ${name}`} actions={actions} disabled={disabled} />
}
