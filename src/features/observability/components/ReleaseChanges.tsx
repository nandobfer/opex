"use client"

import { ExternalLink, GitCommitHorizontal, History } from "lucide-react"
import { EmptyState } from "@/components/feedback/EmptyState"
import { Badge } from "@/components/ui/badge"
import { formatMoment } from "../format"
import type { DeliveryDto, ReleaseChangeDto } from "../types"
import { DeliveryLink } from "./links"

function Deliveries({ title, items }: { title: string; items: readonly DeliveryDto[] }) {
    if (items.length === 0) return null
    return (
        <div className="space-y-1">
            <p className="text-xs text-muted-foreground">{title}</p>
            <ul className="space-y-1">
                {items.map(({ taskId, code, title: name, epicCode, pr }) => (
                    <li key={`${taskId}-${pr.number}`} className="flex flex-wrap items-baseline gap-x-2 text-sm">
                        <DeliveryLink code={code} title={name} />
                        {epicCode && <span className="text-xs text-muted-foreground">Épico {epicCode}</span>}
                        <a href={pr.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
                            PR #{pr.number} <ExternalLink className="h-3 w-3" aria-hidden />
                        </a>
                    </li>
                ))}
            </ul>
        </div>
    )
}

const EMPTY_TEXT = { ok: "Nenhuma entrega registrada no Opex mudou nesta versão.", baseline: "Primeira versão conhecida: não há anterior para comparar.", unchecked: "Entregas ainda não conferidas no GitHub." } as const

/** Versões que entraram no ar no período e as entregas que cada uma trouxe ou retirou. */
export function ReleaseChanges({ changes }: { changes: readonly ReleaseChangeDto[] }) {
    if (changes.length === 0) return <EmptyState icon={History} title="Nenhuma versão nova no período" description="Escolha um período maior para ver as trocas de versão." />
    return (
        <ol className="divide-y">
            {changes.map(({ release, at, rollback, added, removed, state, message }) => (
                <li key={`${release.id}-${at}`} className="space-y-2 py-3 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                        <GitCommitHorizontal className="h-4 w-4 text-primary" aria-hidden />
                        <span className="font-mono font-medium">{release.label}</span>
                        {release.current && <Badge variant="secondary">No ar</Badge>}
                        {rollback && <Badge variant="outline">Volta de versão</Badge>}
                        <span className="text-xs text-muted-foreground">{formatMoment(at)}</span>
                    </div>
                    <Deliveries title="Entrou" items={added} />
                    <Deliveries title="Saiu" items={removed} />
                    {added.length + removed.length === 0 && <p className="text-xs text-muted-foreground">{message ?? EMPTY_TEXT[state]}</p>}
                </li>
            ))}
        </ol>
    )
}
