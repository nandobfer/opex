"use client"

import { Loader2, Sparkles } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useGenerateTaskEstimate } from "@/features/tasks/hooks/useGenerateTaskEstimate"
import type { GraphNodeDto } from "../../graph/types"

const SHOWN = 5

function EstimateRow({ id, label, title }: { id: string; label: string; title: string }) {
    const { running, error, generate } = useGenerateTaskEstimate(id, label)
    return (
        <li>
            <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-xs">
                    <span className="font-mono font-semibold text-primary">{label}</span> {title}
                </span>
                <Button type="button" variant="outline" size="sm" className="h-8 shrink-0" disabled={running} aria-label={`Estimar ${label} com IA`} onClick={() => void generate()}>
                    {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Sparkles className="h-3.5 w-3.5" aria-hidden />} {running ? "Estimando" : "Estimar com IA"}
                </Button>
            </div>
            {error && (
                <p role="alert" className="text-xs text-warning">
                    {error}
                </p>
            )}
        </li>
    )
}

/** Entregas sem estimativa, que impedem o caminho crítico em horas. A linha some quando a estimativa chega. */
export function MissingEstimates({ nodes }: { nodes: readonly GraphNodeDto[] }) {
    const missing = nodes.filter((node) => node.task && !node.concluded && node.estimateHours === null)
    if (!missing.length) return null
    return (
        <ul aria-label="Entregas sem estimativa" className="space-y-1.5">
            {missing.slice(0, SHOWN).map((node) => (
                <EstimateRow key={node.key} id={node.task!.id} label={node.label} title={node.title} />
            ))}
            {missing.length > SHOWN && <li className="text-xs text-muted-foreground">E mais {missing.length - SHOWN} sem estimativa.</li>}
        </ul>
    )
}
