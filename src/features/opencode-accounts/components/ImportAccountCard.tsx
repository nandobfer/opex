"use client"

import { AlertTriangle, Ban, Check, Plus, RefreshCw } from "lucide-react"
import { ActiveItemRow } from "@/components/list/ActiveItemRow"
import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"
import { OPENCODE_IMPORT_STATUS_LABELS } from "../constants"
import { isSelectable } from "../import-logic"
import type { OpencodeImportItemDto, OpencodeImportStatus } from "../types"
import { ImportRenewCheckbox, showsRenewCheckbox } from "./ImportRenewCheckbox"
import { ImportTokenExpiry } from "./ImportTokenExpiry"

const BADGE_CLASS = "h-4 gap-0.5 px-1.5 py-0 text-[10px] leading-none"

const STATUS_STYLE: Record<OpencodeImportStatus, { className: string; icon: typeof Plus; variant: "default" | "secondary" | "outline" }> = {
    new: { className: "", icon: Plus, variant: "default" },
    update: { className: "border border-primary/50 text-primary", icon: RefreshCw, variant: "secondary" },
    unchanged: { className: "font-normal text-muted-foreground", icon: Check, variant: "outline" },
    unknown_provider: { className: "border-destructive/50 text-destructive", icon: Ban, variant: "outline" },
    duplicate: { className: "border-destructive/50 text-destructive", icon: Ban, variant: "outline" },
    id_conflict: { className: "border-destructive/50 text-destructive", icon: Ban, variant: "outline" },
}

/** Selo da situação da conta na importação. */
export function ImportStatusBadge({ status }: { status: OpencodeImportStatus }) {
    const style = STATUS_STYLE[status]
    const Icon = style.icon
    return (
        <Badge variant={style.variant} className={cn(BADGE_CLASS, style.className)} data-status={status}>
            <Icon className="h-2.5 w-2.5" aria-hidden />
            {OPENCODE_IMPORT_STATUS_LABELS[status]}
        </Badge>
    )
}

interface ImportAccountCardProps {
    item: OpencodeImportItemDto
    selected: boolean
    renew: boolean
    /** Mensagem da falha desta conta na última tentativa de importar. */
    failure: string | null
    onToggle: () => void
    onRenewChange: (on: boolean) => void
    now: number
}

/**
 * Uma conta do arquivo na revisão da importação, no card das listas com vários itens em uso (`ActiveItemRow` com
 * `onDeactivate`): clicar marca a conta para importar e clicar de novo desmarca; a marcada fica destacada com o selo
 * "Selecionada". Contas não importáveis ficam sem ação e esmaecidas. Mostra provider e método, a situação, o que muda
 * (sem valores) e, no OAuth, o vencimento do token e o checkbox "Renovar" no canto superior direito.
 */
export function ImportAccountCard({ item, selected, renew, failure, onToggle, onRenewChange, now }: ImportAccountCardProps) {
    const label = item.label || item.existingLabel || "Sem nome"
    const selectable = isSelectable(item.status)
    const detail = [item.existingLabel ? `No OpenCode: «${item.existingLabel}»` : null, item.changes.length > 0 ? `Muda: ${item.changes.join(", ")}` : null, item.note].filter(Boolean).join(" · ")
    return (
        <ActiveItemRow
            as="div"
            label={label}
            sublabel={`${item.providerName} · ${item.methodLabel}`}
            active={selectable && selected}
            activeBadgeLabel="Selecionada"
            activatable={selectable}
            activateLabel={`Selecionar a conta ${label} para importar`}
            onActivate={onToggle}
            onDeactivate={onToggle}
            deactivateLabel={`Tirar a conta ${label} da importação`}
            className={cn(!selectable && "opacity-60", failure && "border-destructive/60")}
            badges={<ImportStatusBadge status={item.status} />}
            trailing={showsRenewCheckbox(item, selectable) ? <ImportRenewCheckbox item={item} label={label} checked={renew} onCheckedChange={onRenewChange} /> : undefined}
        >
            {detail ? <p className="mt-1 text-xs text-muted-foreground">{detail}</p> : null}
            <ImportTokenExpiry item={item} now={now} />
            {failure ? (
                <p className="mt-1.5 flex items-center gap-1.5 text-xs text-destructive" role="alert">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden />
                    {failure}
                </p>
            ) : null}
        </ActiveItemRow>
    )
}
