"use client"

import type { ReactNode } from "react"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import type { DraftImpact } from "../../../graph/draft"

function Block({ title, items, tone }: { title: string; items: readonly ReactNode[]; tone?: string }) {
    if (!items.length) return null
    return (
        <section className="space-y-1">
            <h3 className={tone ?? "font-medium"}>
                {title} ({items.length})
            </h3>
            <ul className="list-disc space-y-0.5 pl-5 text-muted-foreground">
                {items.map((item, index) => (
                    <li key={index} className="break-words">
                        {item}
                    </li>
                ))}
            </ul>
        </section>
    )
}

interface ReviewStructureDialogProps {
    open: boolean
    impact: DraftImpact
    onConfirm: () => void
    onClose: () => void
}

/** Impacto do rascunho antes de gravar: o que nasce, o que muda e quem passa a esperar ou fica livre. */
export function ReviewStructureDialog({ open, impact, onConfirm, onClose }: ReviewStructureDialogProps) {
    return (
        <ConfirmDialog
            open={open}
            onOpenChange={(next) => !next && onClose()}
            title="Salvar a estrutura do épico?"
            description="As mudanças valem no Opex e são enviadas ao GitHub em seguida."
            confirmLabel="Salvar estrutura"
            cancelLabel="Voltar à edição"
            onConfirm={onConfirm}
        >
            <div className="max-h-[50dvh] space-y-3 overflow-y-auto rounded-md border p-3 text-sm" data-testid="structure-impact">
                <Block title="Tarefas novas" items={impact.created} />
                <Block title="Tarefas vinculadas" items={impact.linked.map((item) => (item.transfer ? `${item.label} (sai do épico atual)` : item.label))} />
                <Block title="Dependências novas" items={impact.added.map((link) => `${link.target} dependerá da conclusão de ${link.source}`)} />
                <Block title="Dependências removidas" items={impact.removed.map((link) => `${link.target} deixa de depender de ${link.source}${link.exception ? " (a exceção registrada também sai)" : ""}`)} />
                <Block title="Passam a esperar" tone="font-medium text-warning" items={impact.blocked} />
                <Block title="Ficam livres para começar" tone="font-medium text-success" items={impact.released} />
                <Block title="Mesa aberta com pré-requisito pendente" tone="font-medium text-warning" items={impact.activeBlocked.map((label) => `${label}: a mesa não é interrompida`)} />
            </div>
        </ConfirmDialog>
    )
}
