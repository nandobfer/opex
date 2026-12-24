"use client"

import type { ReactNode } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { AlertCircle, Link2, Loader2, Plus, Redo2, RotateCw, TriangleAlert, Undo2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { EpicStructureDraft } from "../../../hooks/useEpicStructureDraft"
import { GraphTool } from "../EpicGraphToolbar"

interface EpicEditBarProps {
    draft: EpicStructureDraft
    onCreate: () => void
    onLink: () => void
    onDiscard: () => void
    onReview: () => void
}

function Notice({ tone, children, action }: { tone: "warning" | "error"; children: ReactNode; action?: ReactNode }) {
    const Icon = tone === "error" ? AlertCircle : TriangleAlert
    return (
        <motion.div initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 4 }} transition={{ duration: 0.15 }} role={tone === "error" ? "alert" : "status"} className="flex flex-wrap items-center gap-2 text-xs">
            <Icon className={tone === "error" ? "h-4 w-4 shrink-0 text-destructive" : "h-4 w-4 shrink-0 text-warning"} aria-hidden />
            <span className="min-w-0 flex-1 break-words">{children}</span>
            {action}
        </motion.div>
    )
}

/** Barra da edição estrutural, presa ao pé do quadro: os avisos aparecem aqui também em tela cheia. */
export function EpicEditBar({ draft, onCreate, onLink, onDiscard, onReview }: EpicEditBarProps) {
    const { phase, operation, result, error, stale } = draft
    const failedItems = operation?.items.filter((item) => item.error) ?? []
    const skipped = result?.skipped ?? []
    return (
        <div role="region" aria-label="Edição da estrutura" className="space-y-2 border-t bg-card px-3 py-2">
            <AnimatePresence initial={false}>
                {phase === "editing" && error && (
                    <Notice key="error" tone="error">
                        {error}
                    </Notice>
                )}
                {stale && (
                    <Notice
                        key="stale"
                        tone="warning"
                        action={
                            <Button type="button" variant="outline" size="sm" className="h-7" onClick={draft.acceptRevision}>
                                Continuar com a versão atual
                            </Button>
                        }
                    >
                        O épico mudou durante a edição. Suas mudanças foram reaplicadas sobre a versão atual: confira o grafo.
                    </Notice>
                )}
                {phase === "editing" && skipped.length > 0 && (
                    <Notice key="skipped" tone="warning">
                        {skipped.length === 1 ? "Uma mudança não vale mais" : `${skipped.length} mudanças não valem mais`}: {[...new Set(skipped.map((item) => item.reason))].join("; ")}.
                    </Notice>
                )}
                {phase === "failed" && (
                    <Notice key="failed" tone="error">
                        Faltou concluir uma parte. {failedItems.length ? failedItems.map((item) => `${item.label}: ${item.error}`).join("; ") : (operation?.error ?? "Tente novamente.")}
                    </Notice>
                )}
                {phase === "unknown" && (
                    <Notice key="unknown" tone="error">
                        {error ?? "Não foi possível confirmar o envio."} Enviar de novo não duplica o que já foi gravado.
                    </Notice>
                )}
            </AnimatePresence>
            {phase === "editing" ? (
                <div className="flex flex-wrap items-center gap-1.5">
                    <GraphTool label="Desfazer" disabled={!draft.canUndo} onClick={draft.undo}>
                        <Undo2 className="h-4 w-4" aria-hidden />
                    </GraphTool>
                    <GraphTool label="Refazer" disabled={!draft.canRedo} onClick={draft.redo}>
                        <Redo2 className="h-4 w-4" aria-hidden />
                    </GraphTool>
                    <Button type="button" variant="ghost" size="sm" className="h-8" onClick={onCreate}>
                        <Plus className="h-4 w-4" aria-hidden /> Nova tarefa
                    </Button>
                    <Button type="button" variant="ghost" size="sm" className="h-8" onClick={onLink}>
                        <Link2 className="h-4 w-4" aria-hidden /> Vincular tarefa
                    </Button>
                    <span className="ml-auto text-xs text-muted-foreground" aria-live="polite">
                        {draft.count === 0 ? "Arraste de um cartão a outro para ligar" : draft.count === 1 ? "1 mudança" : `${draft.count} mudanças`}
                    </span>
                    <Button type="button" variant="ghost" size="sm" className="h-8" onClick={onDiscard}>
                        {draft.count ? "Descartar" : "Sair da edição"}
                    </Button>
                    {draft.onlyPositions ? (
                        <Button type="button" size="sm" className="h-8" title="As posições ficam só neste navegador" onClick={draft.keepPositions}>
                            Guardar posições
                        </Button>
                    ) : (
                        <Button type="button" size="sm" className="h-8" disabled={!draft.canSave || stale} title={stale ? "Confira a versão atual antes de salvar" : undefined} onClick={onReview}>
                            Revisar e salvar
                        </Button>
                    )}
                </div>
            ) : phase === "saving" ? (
                <p role="status" className="flex h-8 items-center gap-2 text-sm">
                    <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden />
                    Salvando a estrutura{operation && operation.items.length > 1 ? ` (${operation.items.filter((item) => item.status === "done").length} de ${operation.items.length})` : ""}…
                </p>
            ) : (
                <div className="flex flex-wrap justify-end gap-2">
                    <Button type="button" variant="outline" size="sm" className="h-8" onClick={draft.backToEditing} disabled={phase === "unknown"}>
                        Voltar à edição
                    </Button>
                    <Button type="button" size="sm" className="h-8" onClick={draft.retry}>
                        <RotateCw className="h-4 w-4" aria-hidden /> {phase === "unknown" ? "Enviar de novo" : "Tentar novamente"}
                    </Button>
                </div>
            )}
        </div>
    )
}
