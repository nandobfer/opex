"use client"

import { AlertTriangle, Info, Lock } from "lucide-react"
import { Checkbox } from "@/components/ui/checkbox"
import { ColumnIconView } from "@/features/tasks/components/column-icons"
import type { ProjectRef } from "@/features/tasks/types"
import { blockedAfterConversion } from "../../conversion"
import { configText } from "../../execution/status"
import type { ConversionPreviewDto } from "../../types"
import { blockerLabel, blockersOfChild, draftChildLabel, type EpicDraft } from "../../wizard-draft"

interface ReviewStepProps {
    draft: EpicDraft
    projects: readonly ProjectRef[]
    known: (key: string) => string | undefined
    transfers: readonly { key: string; label: string; from: string }[]
    onTransferChange: (transfer: boolean) => void
    preview?: ConversionPreviewDto
}

/** Última etapa: tudo o que será criado ou alterado, antes de gravar. */
export function ReviewStep({ draft, projects, known, transfers, onTransferChange, preview }: ReviewStepProps) {
    const { identity, children, column } = draft
    const nameOf = (blocker: string) => blockerLabel(draft, blocker, known)
    const project = projects.find((item) => item.id === identity.projectId)
    const created = children.filter((child) => child.kind === "new").length
    const imported = children.filter((child) => child.kind === "issue").length
    const blocked = preview ? blockedAfterConversion(preview, draft, nameOf) : []
    const columnText = column.mode === "none" ? "Sem coluna" : `${column.mode === "existing" ? "Usa a coluna" : "Cria a coluna"} "${identity.columnName}"`
    const reparented = children.flatMap((child) => (child.kind !== "new" && child.githubParent ? [{ label: draftChildLabel(child), parent: child.githubParent }] : []))
    const effects = [
        preview ? `${preview.task.code} vira a tarefa principal do épico` : `Cria a tarefa principal${project ? ` e a issue em ${project.repo}` : ""}`,
        columnText,
        ...(created ? [`Cria ${created} ${created === 1 ? "tarefa com issue" : "tarefas com issue"}`] : []),
        ...(imported ? [`Importa ${imported} ${imported === 1 ? "issue" : "issues"}`] : []),
        ...(children.length ? ["Envia ao GitHub as sub-issues e os bloqueios"] : []),
    ]

    return (
        <div className="space-y-5">
            <div className="flex items-start gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border bg-muted/40" style={{ color: identity.color }}>
                    <ColumnIconView icon={identity.icon} className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                    <p className="break-words font-semibold">{identity.title}</p>
                    <p className="text-xs text-muted-foreground">
                        {project?.repo ?? preview?.projectName} · {draft.concluded ? "Já concluído" : "Ativo"}
                    </p>
                </div>
            </div>
            <section aria-label="O que será feito" className="space-y-1.5">
                <h3 className="text-xs font-semibold">O que será feito</h3>
                <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                    {effects.map((effect) => (
                        <li key={effect}>{effect}</li>
                    ))}
                </ul>
            </section>
            <section aria-label="Execução" className="space-y-1.5">
                <h3 className="text-xs font-semibold">Execução</h3>
                <p className="text-sm text-muted-foreground">{configText(draft.execution)}</p>
                <p className="flex items-start gap-2 text-sm">
                    <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden /> Nenhuma mesa será aberta ao {preview ? "converter" : "criar"}.
                </p>
            </section>
            {children.length > 0 && (
                <section aria-label="Entregas na ordem" className="space-y-1.5">
                    <h3 className="text-xs font-semibold">Entregas na ordem ({children.length})</h3>
                    <ol className="divide-y rounded-md border">
                        {children.map((child, index) => {
                            const blockers = blockersOfChild(draft, child.key)
                            return (
                                <li key={child.key} className="flex gap-3 px-3 py-2 text-sm">
                                    <span className="w-6 shrink-0 text-right font-mono text-xs text-muted-foreground">{index + 1}</span>
                                    <div className="min-w-0 flex-1">
                                        <p className="break-words">
                                            {child.kind !== "new" && <span className="mr-2 font-mono text-xs font-semibold text-primary">{draftChildLabel(child)}</span>}
                                            {child.title}
                                        </p>
                                        {blockers.length > 0 && <p className="break-words text-xs text-muted-foreground">Depende de {blockers.map(nameOf).join(", ")}</p>}
                                    </div>
                                </li>
                            )
                        })}
                    </ol>
                </section>
            )}
            {blocked.length > 0 && (
                <section aria-label="Tarefas que ficarão bloqueadas" className="space-y-1.5 rounded-md border border-warning/40 bg-warning/10 p-3">
                    <h3 className="flex items-center gap-2 text-xs font-semibold">
                        <Lock className="h-3.5 w-3.5 text-warning" aria-hidden /> Ficarão bloqueadas ({blocked.length})
                    </h3>
                    <ul className="space-y-1 text-xs">
                        {blocked.map((item) => (
                            <li key={item.key} className="break-words">
                                <span className="font-mono font-semibold">{item.label}</span> <span className="text-muted-foreground">{item.reasons.join("; ")}</span>
                            </li>
                        ))}
                    </ul>
                </section>
            )}
            {reparented.length > 0 && (
                <section aria-label="Sub-issues que mudam de pai" className="space-y-1.5 rounded-md border border-warning/40 bg-warning/10 p-3">
                    <h3 className="flex items-center gap-2 text-xs font-semibold">
                        <AlertTriangle className="h-3.5 w-3.5 text-warning" aria-hidden /> Mudam de pai no GitHub ({reparented.length})
                    </h3>
                    <ul className="space-y-1 text-xs">
                        {reparented.map((item) => (
                            <li key={item.label} className="break-words">
                                <span className="font-mono font-semibold">{item.label}</span> <span className="text-muted-foreground">deixa de ser sub-issue de {item.parent}</span>
                            </li>
                        ))}
                    </ul>
                </section>
            )}
            {transfers.length > 0 && (
                <div className="space-y-2 rounded-md border border-warning/40 bg-warning/10 p-3 text-sm">
                    <p className="flex items-start gap-2">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
                        <span className="min-w-0 break-words">{transfers.map((item) => `${item.label} sai de ${item.from}`).join("; ")}.</span>
                    </p>
                    <label className="flex items-center gap-2">
                        <Checkbox checked={draft.transfer} onCheckedChange={(checked) => onTransferChange(checked === true)} aria-label="Confirmar a transferência entre épicos" />
                        Confirmo a transferência para este épico
                    </label>
                </div>
            )}
        </div>
    )
}
