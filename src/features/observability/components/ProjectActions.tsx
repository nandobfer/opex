"use client"

import { useState, type ReactNode } from "react"
import Link from "next/link"
import { Archive, ArchiveRestore, Pencil } from "lucide-react"
import type { ActionsMenuItem } from "@/components/ui/actions-menu"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { ReasonButton } from "@/components/ui/reason-button"
import { OPEX_PROJECT, projectEditPath } from "../constants"
import { useArchiveProject } from "../hooks/useObservabilityProjects"
import type { ObservabilityProjectDetailDto } from "../types"

const OPEX_REASON = "O Opex não pode ser arquivado: a saúde do painel depende dele"
const ARCHIVE_EFFECTS = ["A coleta para e o projeto sai da lista de ativos.", "O histórico e os vínculos continuam disponíveis, só para leitura.", "O período arquivado fica como lacuna, mesmo depois de restaurar."]

interface ProjectActions {
    actions: ReactNode
    menuActions: ActionsMenuItem[]
    dialog: ReactNode
    /** Para o aviso do projeto arquivado. */
    restore: ReactNode
}

/** Editar, arquivar e restaurar: os botões do cabeçalho, os mesmos itens no menu das telas estreitas e a confirmação. */
export function useProjectActions(project: string, name: string, detail: ObservabilityProjectDetailDto | undefined): ProjectActions {
    const [confirming, setConfirming] = useState(false)
    const change = useArchiveProject(project)
    const archived = Boolean(detail?.archivedAt)
    const blocked = project === OPEX_PROJECT ? OPEX_REASON : null
    const run = (archive: boolean) => detail && change.mutate({ archive, version: detail.version }, { onSettled: () => setConfirming(false) })
    const restore = (
        <Button type="button" variant="outline" size="sm" className="h-9 gap-1.5 bg-transparent" disabled={!detail || change.isPending} onClick={() => run(false)}>
            <ArchiveRestore className="h-4 w-4" aria-hidden /> Restaurar
        </Button>
    )
    return {
        actions: (
            <>
                <Button asChild variant="outline" size="sm" className="h-9 gap-1.5">
                    <Link href={projectEditPath(project)}>
                        <Pencil className="h-4 w-4" aria-hidden /> Editar
                    </Link>
                </Button>
                {!archived && (
                    <ReasonButton variant="outline" size="sm" className="h-9" disabledReason={blocked} disabled={!detail || change.isPending} onClick={() => setConfirming(true)}>
                        <Archive className="h-4 w-4" aria-hidden /> Arquivar
                    </ReasonButton>
                )}
            </>
        ),
        menuActions: [
            { key: "edit", label: "Editar", icon: Pencil, href: projectEditPath(project) },
            ...(archived ? [] : [{ key: "archive", label: "Arquivar", icon: Archive, destructive: true, disabled: !detail || change.isPending || blocked !== null, reason: blocked, onSelect: () => setConfirming(true) }]),
        ],
        restore,
        dialog: <ConfirmDialog open={confirming} onOpenChange={setConfirming} title={`Arquivar ${name}?`} description="Você pode restaurar quando quiser." items={ARCHIVE_EFFECTS} confirmLabel="Arquivar" variant="destructive" pending={change.isPending} onConfirm={() => run(true)} />,
    }
}
