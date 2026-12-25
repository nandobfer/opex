"use client"

import { Badge } from "@/components/ui/badge"
import { Disclosure } from "@/components/ui/disclosure"
import { Markdown } from "@/components/ui/markdown"
import { SelectionCheckbox } from "@/components/ui/selection-checkbox"
import { cn } from "@/lib/utils"
import { PROPOSAL_TYPE_LABELS } from "../../constants"
import type { ProposalDetailDto } from "../../types"

interface ApprovalReviewProps {
    proposal: ProposalDetailDto
    /** Uma só: a descrição já aparece aberta. */
    single: boolean
    dependencies: readonly string[]
    /** A descrição com a dependência recém-marcada ainda está chegando. */
    updating: boolean
    onDependencies: (ids: string[]) => void
}

/** Conferência antes de criar: a descrição mostrada é a que será gravada na tarefa e enviada à issue. */
export function ApprovalReview({ proposal, single, dependencies, updating, onDependencies }: ApprovalReviewProps) {
    const { title, type, code, target, incomplete, description, suggestedDependencies, dependencyOptions } = proposal
    const suggested = new Set(suggestedDependencies.map(({ id }) => id))
    const options = [...suggestedDependencies, ...dependencyOptions.filter(({ id }) => !suggested.has(id))]
    const toggle = (id: string) => onDependencies(dependencies.includes(id) ? dependencies.filter((item) => item !== id) : [...dependencies, id])
    return (
        <article className="space-y-3 rounded-lg border p-3">
            <header className="space-y-1.5">
                <h3 className="break-words text-sm font-semibold">{title}</h3>
                <div className="flex flex-wrap gap-1.5">
                    <Badge variant="outline">{PROPOSAL_TYPE_LABELS[type]}</Badge>
                    <Badge variant="outline">{code ?? "Épico"}</Badge>
                </div>
                <p className="break-words text-xs text-muted-foreground">
                    {target.projectName ?? "Projeto não encontrado"} · {target.repo ? `issue em ${target.repo}` : "o projeto não tem repositório para a issue"}
                </p>
            </header>
            {incomplete && (
                <p role="alert" className="text-sm text-(--chart-negative-3)">
                    Faltam a experiência, os critérios de aceite ou os testes. Edite a proposta antes de aprovar.
                </p>
            )}
            <Disclosure label="Ver a descrição da tarefa" openLabel="Ocultar a descrição" defaultOpen={single}>
                <div aria-busy={updating} className={cn("rounded-md border bg-muted/30 p-3 text-sm transition-opacity", single ? "max-h-[40dvh]" : "max-h-72", "overflow-y-auto", updating && "opacity-60")}>
                    <Markdown>{description}</Markdown>
                </div>
            </Disclosure>
            {options.length > 0 && (
                <Disclosure label={dependencies.length ? `Dependências marcadas (${dependencies.length})` : suggested.size ? `Dependências: ${suggested.size} sugerida${suggested.size === 1 ? "" : "s"}, nenhuma marcada` : "Dependências: nenhuma marcada"} defaultOpen={suggested.size > 0}>
                    <ul className="max-h-48 space-y-1.5 overflow-y-auto">
                        {options.map((option) => (
                            <li key={option.id} className="flex items-start gap-2 text-sm">
                                <SelectionCheckbox checked={dependencies.includes(option.id)} onToggle={() => toggle(option.id)} label={`Depende de ${option.code}: ${option.title}`} className="mt-0.5" />
                                <span className="min-w-0 break-words">
                                    <span className="font-mono text-xs text-muted-foreground">{option.code}</span> {option.title}
                                    {suggested.has(option.id) && <span className="text-xs text-info"> · sugerida pela análise</span>}
                                </span>
                            </li>
                        ))}
                    </ul>
                </Disclosure>
            )}
        </article>
    )
}
