"use client"

import { useState } from "react"
import { format } from "date-fns"
import { ptBR } from "date-fns/locale"
import { AnimatePresence, motion } from "framer-motion"
import { History, RotateCcw } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { muralAuthorPhrase } from "../../../murals/author-label"
import { MURAL_LAYOUT_HISTORY } from "../../../murals/limits"
import type { MuralRevisionDto, MuralSummaryDto } from "../../../murals/types"
import { useRestoreRoutineMuralRevision, useRoutineMuralRevisions } from "../../../hooks/useRoutineMurals"

const sizeLabel = (sizes: MuralRevisionDto["sizes"]) => `HTML ${sizes.html.toLocaleString("pt-BR")} · CSS ${sizes.css.toLocaleString("pt-BR")} · JS ${sizes.js.toLocaleString("pt-BR")} caracteres`

/**
 * Histórico do layout de um mural (OPE-256): as últimas versões com autor e data, e "Voltar a esta versão" com
 * confirmação. Voltar grava o layout escolhido como uma versão nova (nada é apagado; os dados não mudam).
 */
export function MuralHistoryPanel({ agentId, mural }: { agentId: string; mural: Pick<MuralSummaryDto, "id" | "name"> }) {
    const revisions = useRoutineMuralRevisions(agentId, mural.id)
    const restore = useRestoreRoutineMuralRevision(agentId)
    const [target, setTarget] = useState<number | null>(null)
    return (
        <div className="space-y-2" data-testid="mural-history">
            <p className="flex items-center gap-1.5 text-xs font-semibold">
                <History className="h-3.5 w-3.5 text-primary" aria-hidden /> Histórico do layout
                <span className="font-normal text-muted-foreground">(últimas {MURAL_LAYOUT_HISTORY} versões)</span>
            </p>
            {revisions.isLoading ? (
                <div className="space-y-1.5">
                    {[0, 1].map((index) => (
                        <Skeleton key={index} className="h-12 w-full" />
                    ))}
                </div>
            ) : revisions.isError ? (
                <div className="flex flex-wrap items-center gap-2 text-xs text-destructive" role="alert">
                    Não foi possível carregar o histórico.
                    <Button type="button" variant="outline" size="sm" className="h-7" onClick={() => void revisions.refetch()}>
                        Tentar novamente
                    </Button>
                </div>
            ) : !revisions.data?.length ? (
                <p className="text-xs text-muted-foreground">O layout ainda não foi escrito: o agente escreve na próxima execução, ou peça ao Agente Opex ou ao Maddox.</p>
            ) : (
                <ul className="space-y-1.5">
                    <AnimatePresence initial={false}>
                        {revisions.data.map((revision) => (
                            <motion.li key={revision.layoutRevision} layout="position" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.18 }} className="flex items-start justify-between gap-2 rounded-md bg-muted/40 px-2.5 py-2 text-xs">
                                <div className="min-w-0 space-y-0.5">
                                    <p className="flex flex-wrap items-center gap-1.5 font-medium">
                                        Versão {revision.layoutRevision}
                                        {revision.current && <Badge variant="secondary">Atual</Badge>}
                                        {revision.restoredFrom !== null && <span className="font-normal text-muted-foreground">(voltou à versão {revision.restoredFrom})</span>}
                                    </p>
                                    <p className="text-muted-foreground">
                                        {muralAuthorPhrase(revision.by).replace(/^./, (char) => char.toUpperCase())} em {format(new Date(revision.at), "dd/MM/yyyy 'às' HH:mm", { locale: ptBR })}
                                    </p>
                                    <p className="text-muted-foreground">{sizeLabel(revision.sizes)}</p>
                                </div>
                                {!revision.current && (
                                    <Button type="button" variant="ghost" size="sm" className="h-7 shrink-0 gap-1 px-2" disabled={restore.isPending} onClick={() => setTarget(revision.layoutRevision)}>
                                        <RotateCcw className="h-3.5 w-3.5" aria-hidden /> Voltar a esta versão
                                    </Button>
                                )}
                            </motion.li>
                        ))}
                    </AnimatePresence>
                </ul>
            )}
            <ConfirmDialog
                open={target !== null}
                onOpenChange={(open) => !open && setTarget(null)}
                title={`Voltar o layout de "${mural.name}" à versão ${target ?? ""}?`}
                description="O layout dessa versão vira uma versão nova, e as abas de todos os agentes com acesso recarregam com ele. Nada é apagado: você pode voltar de novo pelo histórico. Os dados do mural não mudam."
                confirmLabel="Voltar a esta versão"
                pending={restore.isPending}
                onConfirm={() => target !== null && restore.mutate({ muralId: mural.id, revision: target }, { onSettled: () => setTarget(null) })}
            />
        </div>
    )
}
