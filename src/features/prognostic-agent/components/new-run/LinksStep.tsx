"use client"

import { Link2 } from "lucide-react"
import { EmptyState } from "@/components/feedback/EmptyState"
import { AssociationItem } from "@/features/observability/components/AssociationItem"
import type { NewRunState } from "../../hooks/useNewRun"

/** Etapa 3 (opcional): que operações pertencem a cada entrega. Sem confirmação, a medição fica no épico. */
export function LinksStep({ state: { preview, selection, query } }: { state: NewRunState }) {
    const chosen = new Set(selection.ids)
    const links = (preview?.links ?? []).filter(({ task }) => chosen.has(task.id))
    if (links.length === 0) return <EmptyState icon={Link2} title="Nenhum vínculo sugerido" description="As medições destas entregas serão analisadas no nível do épico." />
    return (
        <div className="space-y-2">
            <p className="text-sm text-muted-foreground">Confirme as operações que pertencem a cada entrega. O que ficar sem confirmação é analisado no nível do épico.</p>
            <ul className="max-h-96 divide-y overflow-y-auto rounded-lg border px-3" aria-label="Vínculos entre operações e entregas">
                {links.map((link) => (
                    <li key={`${link.projectId}:${link.operation}:${link.task.id}`}>
                        <AssociationItem project={link.projectId} readOnly={false} item={link} onDecided={() => void query.refetch()}>
                            <p className="break-words font-medium">{link.label}</p>
                            <p className="break-words text-xs text-muted-foreground">
                                <span className="font-mono">{link.task.code}</span> {link.task.title}
                            </p>
                            {link.shared && <p className="text-xs text-muted-foreground">Usada por mais de uma entrega: fica no nível do épico.</p>}
                        </AssociationItem>
                    </li>
                ))}
            </ul>
        </div>
    )
}
