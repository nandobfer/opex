"use client"

import type { ReactNode } from "react"
import { AnimatePresence, motion, useReducedMotion } from "framer-motion"
import { History, Pencil, Share2, Trash2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { muralAuthorPhrase } from "../../../murals/author-label"
import type { MuralOwnerFormInput } from "../../../murals/schemas"
import type { MuralSummaryDto } from "../../../murals/types"
import type { RoutineAgentOption } from "../../RoutineAgentPicker"
import { MuralForm } from "./MuralForm"
import { MuralHistoryPanel } from "./MuralHistoryPanel"
import { MURAL_ROW_ACTIONS, MURAL_ROW_LINE, MURAL_ROW_PANEL } from "./murals-section-layout"

export type MuralRowPanel = "edit" | "history" | null

/** Agentes com acesso além do agente da tela (o selo "Compartilhado com N"). */
export const sharedWith = (mural: Pick<MuralSummaryDto, "access">, agentId: string) => mural.access.filter((agent) => agent.agentId !== agentId)

/**
 * Uma linha da seção Murais (OPE-256): alça de arrastar, nome, descrição, os selos "Criado por …" e "Compartilhado com
 * N", e as ações Editar, Histórico e Excluir. Editar e Histórico abrem um painel na própria linha.
 */
export function MuralRow({
    mural,
    agentId,
    handle,
    panel,
    agents,
    pending,
    onPanel,
    onSave,
    onDelete,
    accessConflict = false,
    conflictAgentIds = null,
    onAccessReloaded,
}: {
    mural: MuralSummaryDto
    agentId: string
    handle: ReactNode
    panel: MuralRowPanel
    agents: RoutineAgentOption[]
    pending: boolean
    onPanel: (panel: MuralRowPanel) => void
    onSave: (values: MuralOwnerFormInput, initial: MuralOwnerFormInput) => void
    onDelete: () => void
    /** O último salvar recebeu 409 `MURAL_ACCESS_CHANGED`: o formulário pede para recarregar os acessos atuais. */
    accessConflict?: boolean
    /** Acesso atual devolvido pelo 409 (vence a lista em cache, que pode ainda estar sendo relida). */
    conflictAgentIds?: string[] | null
    onAccessReloaded?: () => void
}) {
    const reduced = useReducedMotion()
    const others = sharedWith(mural, agentId)
    const toggle = (next: Exclude<MuralRowPanel, null>) => onPanel(panel === next ? null : next)
    return (
        <div data-testid="mural-row">
            <div className={MURAL_ROW_LINE}>
                <span className="pt-0.5">{handle}</span>
                <div className="min-w-0 flex-1 space-y-1">
                    <p className="truncate text-sm font-medium" title={mural.name}>
                        {mural.name}
                    </p>
                    {mural.description && <p className="line-clamp-2 text-xs text-muted-foreground">{mural.description}</p>}
                    <div className="flex flex-wrap gap-1.5">
                        <Badge variant="outline" className="font-normal" data-testid="mural-created-by">
                            Criado {muralAuthorPhrase(mural.createdBy)}
                        </Badge>
                        {others.length > 0 && (
                            <Badge variant="secondary" className="gap-1 font-normal" title={others.map((agent) => agent.name).join(", ")} data-testid="mural-shared">
                                <Share2 className="h-3 w-3" aria-hidden /> Compartilhado com {others.length}
                            </Badge>
                        )}
                        {mural.layoutEmpty && (
                            <Badge variant="outline" className="font-normal text-muted-foreground">
                                Layout vazio
                            </Badge>
                        )}
                    </div>
                </div>
                <div className={MURAL_ROW_ACTIONS}>
                    <Button type="button" variant={panel === "edit" ? "secondary" : "ghost"} size="sm" className="h-7 gap-1 px-2" aria-expanded={panel === "edit"} onClick={() => toggle("edit")} aria-label={`Editar o mural ${mural.name}`}>
                        <Pencil className="h-3.5 w-3.5" aria-hidden /> <span className="hidden sm:inline">Editar</span>
                    </Button>
                    <Button type="button" variant={panel === "history" ? "secondary" : "ghost"} size="sm" className="h-7 gap-1 px-2" aria-expanded={panel === "history"} onClick={() => toggle("history")} aria-label={`Histórico do layout do mural ${mural.name}`}>
                        <History className="h-3.5 w-3.5" aria-hidden /> <span className="hidden sm:inline">Histórico</span>
                    </Button>
                    <Button type="button" variant="ghost" size="sm" className="h-7 gap-1 px-2 text-destructive hover:text-destructive" onClick={onDelete} aria-label={`Excluir o mural ${mural.name}`}>
                        <Trash2 className="h-3.5 w-3.5" aria-hidden /> <span className="hidden sm:inline">Excluir</span>
                    </Button>
                </div>
            </div>
            <AnimatePresence initial={false} mode="wait">
                {panel && (
                    <motion.div key={panel} initial={reduced ? false : { opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={reduced ? { opacity: 0 } : { opacity: 0, height: 0 }} transition={{ duration: 0.2 }} className="overflow-hidden">
                        <div className={MURAL_ROW_PANEL}>
                            {panel === "edit" ? (
                                <MuralForm
                                    idPrefix={`mural-${mural.id}`}
                                    initial={{ nome: mural.name, descricao: mural.description, agentIds: mural.access.map((agent) => agent.agentId) }}
                                    agents={agents}
                                    pending={pending}
                                    submitLabel="Salvar mural"
                                    onSubmit={onSave}
                                    onCancel={() => onPanel(null)}
                                    liveAgentIds={conflictAgentIds ?? mural.access.map((agent) => agent.agentId)}
                                    accessConflict={accessConflict}
                                    onAccessReloaded={onAccessReloaded}
                                />
                            ) : (
                                <MuralHistoryPanel agentId={agentId} mural={mural} />
                            )}
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    )
}
