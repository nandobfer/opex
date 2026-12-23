"use client"

import { Checkbox } from "@/components/ui/checkbox"
import { cn } from "@/lib/utils"
import { EPIC_MAX_CHILDREN } from "../../constants"
import { candidateNode, CONVERSION_ORIGIN_LABELS, isStrongOrigin } from "../../conversion"
import type { ConversionCandidateDto, ConversionPreviewDto } from "../../types"
import { childNode, toggleCandidate, type EpicDraft } from "../../wizard-draft"

interface CandidatesListProps {
    draft: EpicDraft
    preview: Pick<ConversionPreviewDto, "candidates">
    /** Só parte das candidatas (busca). */
    visible?: readonly ConversionCandidateDto[]
    title?: string
    onChange: (update: (draft: EpicDraft) => EpicDraft) => void
}

/** Candidatas encontradas (conversão ou sub-issues de uma issue), com a origem de cada uma e o que impede a escolha. */
export function CandidatesList({ draft, preview, visible = preview.candidates, title = "Tarefas encontradas", onChange }: CandidatesListProps) {
    const chosen = new Set(draft.children.map(childNode))
    const full = draft.children.length >= EPIC_MAX_CHILDREN
    if (!preview.candidates.length) return <p className="rounded-md border border-dashed px-3 py-4 text-center text-sm text-muted-foreground">Nenhuma tarefa relacionada foi encontrada. Acrescente pela busca abaixo.</p>
    return (
        <fieldset className="space-y-2">
            <legend className="text-xs font-semibold">{title} ({preview.candidates.length})</legend>
            <ul className="max-h-[28rem] space-y-1.5 overflow-y-auto pr-1">
                {visible.map((candidate) => {
                    const checked = chosen.has(candidateNode(candidate))
                    const label = candidate.task?.code ?? `${candidate.issue!.repo}#${candidate.issue!.number}`
                    const id = `candidate-${candidate.key}`
                    return (
                        <li key={candidate.key} className={cn("flex items-start gap-3 rounded-md border px-3 py-2", checked ? "border-primary/50 bg-primary/5" : "bg-muted/20")}>
                            <Checkbox id={id} className="mt-0.5" checked={checked} disabled={(Boolean(candidate.conflict) || full) && !checked} aria-label={`Incluir ${label}`} onCheckedChange={() => onChange((current) => toggleCandidate(current, preview, candidate.key))} />
                            <label htmlFor={id} className="min-w-0 flex-1 space-y-1 text-sm">
                                <span className="flex flex-wrap items-center gap-x-2">
                                    <span className="font-mono text-xs font-semibold text-primary">{label}</span>
                                    {candidate.alias && <span className="font-mono text-[10px] text-muted-foreground">{candidate.alias}</span>}
                                    <span className="min-w-0 break-words">{candidate.title}</span>
                                </span>
                                <span className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                                    {candidate.origins.map((origin) => (
                                        <span key={origin} className={cn("rounded px-1.5 py-0.5", isStrongOrigin([origin]) ? "bg-primary/15 text-foreground" : "bg-muted")}>
                                            {CONVERSION_ORIGIN_LABELS[origin]}
                                        </span>
                                    ))}
                                    <span>{[candidate.projectName, candidate.columnName ?? (candidate.task ? null : "Issue sem tarefa: será importada")].filter(Boolean).join(" · ")}</span>
                                </span>
                                {candidate.dependencies.length > 0 && <span className="block break-words text-xs text-muted-foreground">Depende de {candidate.dependencies.map((item) => item.label).join(", ")}</span>}
                                {candidate.currentEpic && <span className="block text-xs text-warning">Hoje está no épico {candidate.currentEpic.code}: incluir é uma transferência</span>}
                                {candidate.conflict && <span className="block text-xs text-destructive">{candidate.conflict}</span>}
                            </label>
                        </li>
                    )
                })}
            </ul>
        </fieldset>
    )
}
