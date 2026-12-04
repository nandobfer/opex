"use client"

import { AlertTriangle, Copy, KeyRound, Plus, Repeat } from "lucide-react"
import { ActiveItemRow } from "@/components/list/ActiveItemRow"
import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"
import { ROUTINE_ENGINE_LABELS } from "../../schemas"
import { ROUTINE_IMPORT_STATUS_LABELS, type RoutineImportItemDto, type RoutineImportStatus } from "../../transfer"

const BADGE_CLASS = "h-4 gap-0.5 px-1.5 py-0 text-[10px] leading-none"

const STATUS_STYLE: Record<RoutineImportStatus, { className: string; icon: typeof Plus; variant: "default" | "secondary" | "outline" }> = {
    new: { className: "", icon: Plus, variant: "default" },
    exists: { className: "border border-primary/50 text-primary", icon: Copy, variant: "secondary" },
    repeated: { className: "font-normal text-muted-foreground", icon: Repeat, variant: "outline" },
}

/** Selo da situação do agente na importação. */
export function RoutineImportStatusBadge({ status }: { status: RoutineImportStatus }) {
    const style = STATUS_STYLE[status]
    const Icon = style.icon
    return (
        <Badge variant={style.variant} className={cn(BADGE_CLASS, style.className)} data-status={status}>
            <Icon className="h-2.5 w-2.5" aria-hidden />
            {ROUTINE_IMPORT_STATUS_LABELS[status]}
        </Badge>
    )
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

/** Linhas de detalhe do card: agente de mesmo nome, diferenças, gatilhos desligados e webhook. */
function detailsOf(item: RoutineImportItemDto): string[] {
    const lines: string[] = []
    if (item.existing) lines.push(`No Opex: «${item.existing.title}»${item.existing.archived ? " (arquivado)" : ""} · ${item.changes.length ? `Difere em: ${item.changes.join(", ")}` : "Igual ao existente"}`)
    const triggers = [item.scheduledDisabled > 0 ? `${plural(item.scheduledDisabled, "gatilho agendado será desligado", "gatilhos agendados serão desligados")}` : null, item.webhook ? "a URL do webhook muda (é a do agente novo)" : null].filter(Boolean)
    if (triggers.length) lines.push(`Nasce pausado: ${triggers.join(" · ")}`)
    else lines.push("Nasce pausado")
    return lines
}

/**
 * Um agente do arquivo na revisão da importação (OPE-257), no card das listas com vários itens em uso (`ActiveItemRow`):
 * clicar marca para importar e clicar de novo desmarca. Mostra o nome com que será criado, motor e modelo, a situação,
 * as diferenças em relação ao agente de mesmo nome, os segredos a preencher e os avisos do ambiente.
 */
export function RoutineImportAgentCard({ item, selected, onToggle }: { item: RoutineImportItemDto; selected: boolean; onToggle: () => void }) {
    const renamed = item.finalName !== item.name
    return (
        <ActiveItemRow
            as="div"
            label={item.finalName}
            sublabel={`${ROUTINE_ENGINE_LABELS[item.engine]}${item.model ? ` · ${item.model}` : ""}`}
            active={selected}
            activeBadgeLabel="Selecionado"
            activatable
            activateLabel={`Selecionar o agente ${item.finalName} para importar`}
            onActivate={onToggle}
            onDeactivate={onToggle}
            deactivateLabel={`Tirar o agente ${item.finalName} da importação`}
            badges={<RoutineImportStatusBadge status={item.status} />}
        >
            <p className="mt-1 text-xs" data-testid="routine-import-final-name">
                Será criado como <strong className="font-semibold text-foreground">{item.finalName}</strong>
                {renamed ? <span className="text-muted-foreground"> (no arquivo: «{item.name}»)</span> : null}
            </p>
            {detailsOf(item).map((line) => (
                <p key={line} className="mt-1 text-xs text-muted-foreground">
                    {line}
                </p>
            ))}
            {item.secretNames.length ? (
                <p className="mt-1 flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                    <KeyRound className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
                    Segredos a preencher:
                    {item.secretNames.map((name) => (
                        <code key={name} className="rounded bg-muted px-1.5 py-0.5">
                            {name}
                        </code>
                    ))}
                </p>
            ) : null}
            {item.warnings.map((warning) => (
                <p key={warning} className="mt-1 flex items-start gap-1.5 text-xs text-muted-foreground">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
                    {warning}
                </p>
            ))}
        </ActiveItemRow>
    )
}
