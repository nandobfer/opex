"use client"

import { Checkbox } from "@/components/ui/checkbox"
import { cn } from "@/lib/utils"
import { candidateNode, CONVERSION_ORIGIN_LABELS, isStrongOrigin } from "../../conversion"
import type { ConversionPreviewDto } from "../../types"
import { childNode, toggleCandidate, type EpicDraft } from "../../wizard-draft"

interface CandidatesListProps {
    draft: EpicDraft
    preview: ConversionPreviewDto
    onChange: (update: (draft: EpicDraft) => EpicDraft) => void
}

/** Candidatas encontradas na conversão, com a origem de cada uma e o que impede a escolha. */
export function CandidatesList({ draft, preview, onChange }: CandidatesListProps) {
    const chosen = new Set(draft.children.map(childNode))
    if (!preview.candidates.length) return <p className="rounded-md border border-dashed px-3 py-4 text-center text-sm text-muted-foreground">Nenhuma tarefa relacionada foi encontrada. Acrescente pela busca abaixo.</p>
    return (
        <fieldset className="space-y-2">
            <legend className="text-xs font-semibold">Tarefas encontradas ({preview.candidates.length})</legend>
            <ul className="max-h-[28rem] space-y-1.5 overflow-y-auto pr-1">
                {preview.candidates.map((candidate) => {
                    const checked = chosen.has(candidateNode(candidate))
                    const label = candidate.task?.code ?? `${candidate.issue!.repo}#${candidate.issue!.number}`
                    const id = `candidate-${candidate.key}`
                    return (
                        <li key={candidate.key} className={cn("flex items-start gap-3 rounded-md border px-3 py-2", checked ? "border-primary/50 bg-primary/5" : "bg-muted/20")}>
                            <Checkbox id={id} className="mt-0.5" checked={checked} disabled={Boolean(candidate.conflict) && !checked} aria-label={`Incluir ${label}`} onCheckedChange={() => onChange((current) => toggleCandidate(current, preview, candidate.key))} />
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
