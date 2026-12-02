"use client"

import { AlertTriangle, Ban, Check, Plus, RefreshCw, Undo2, X } from "lucide-react"
import { ActiveItemRow } from "@/components/list/ActiveItemRow"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { OPENCODE_IMPORT_STATUS_LABELS } from "../constants"
import type { OpencodeImportItemDto, OpencodeImportStatus } from "../types"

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
    removed: boolean
    /** Mensagem da falha desta conta na última tentativa de importar. */
    failure: string | null
    onToggle: () => void
}

/**
 * Uma conta do arquivo na revisão da importação, no mesmo card das contas da aba (`ActiveItemRow`): provider e
 * método, o selo do que vai acontecer, o que muda (sem valores) e Remover da importação / Desfazer.
 */
export function ImportAccountCard({ item, removed, failure, onToggle }: ImportAccountCardProps) {
    const label = item.label || item.existingLabel || "Sem nome"
    const detail = [item.existingLabel ? `No OpenCode: «${item.existingLabel}»` : null, item.changes.length > 0 ? `Muda: ${item.changes.join(", ")}` : null, item.note].filter(Boolean).join(" · ")
    return (
        <ActiveItemRow
            as="div"
            label={label}
            sublabel={`${item.providerName} · ${item.methodLabel}`}
            active={false}
            activatable={false}
            activateLabel={label}
            onActivate={() => undefined}
            className={cn(removed && "opacity-50", failure && "border-destructive/60")}
            badges={removed ? <Badge variant="outline" className={cn(BADGE_CLASS, "font-normal text-muted-foreground")}>Removida</Badge> : <ImportStatusBadge status={item.status} />}
            actions={
                removed ? null : (
                    <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label={`Remover ${label} da importação`} title="Remover da importação" onClick={onToggle}>
                        <X className="h-4 w-4" aria-hidden />
                    </Button>
                )
            }
        >
            {removed ? (
                <p className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                    Fora da importação
                    <Button type="button" size="sm" variant="ghost" className="pointer-events-auto h-6 gap-1 px-1.5 text-xs" aria-label={`Desfazer a remoção de ${label}`} onClick={onToggle}>
                        <Undo2 className="h-3 w-3" aria-hidden />
                        Desfazer
                    </Button>
                </p>
            ) : detail ? (
                <p className="mt-1 text-xs text-muted-foreground">{detail}</p>
            ) : null}
            {failure ? (
                <p className="mt-1.5 flex items-center gap-1.5 text-xs text-destructive" role="alert">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden />
                    {failure}
                </p>
            ) : null}
        </ActiveItemRow>
    )
}
