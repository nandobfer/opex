"use client"

import { formatDistanceToNow } from "date-fns"
import { ptBR } from "date-fns/locale"
import { LayoutDashboard } from "lucide-react"
import type { MuralAuthorDto, MuralSummaryDto } from "../../murals/types"
import { MURAL_HEADER } from "./mural-layout"

const authorLabel = (author: MuralAuthorDto) => (author.kind === "owner" ? "você" : author.kind === "system" ? `Opex (${author.reason})` : (author.agentName ?? "um agente rotineiro"))

/** Cabeçalho do mural: nome, descrição e quem alterou por último (OPE-255). */
export function MuralHeader({ mural }: { mural: Pick<MuralSummaryDto, "name" | "description" | "lastChange" | "revision"> }) {
    return (
        <div className={MURAL_HEADER} data-testid="mural-header">
            <div className="min-w-0 space-y-0.5">
                <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                    <LayoutDashboard className="h-4 w-4 shrink-0 text-primary" aria-hidden /> {mural.name}
                </h2>
                {mural.description && <p className="text-xs text-muted-foreground">{mural.description}</p>}
            </div>
            {mural.lastChange && (
                <p className="shrink-0 text-xs text-muted-foreground" title={`Revisão ${mural.revision}`}>
                    Atualizado por {authorLabel(mural.lastChange.by)} {formatDistanceToNow(new Date(mural.lastChange.at), { addSuffix: true, locale: ptBR })}
                </p>
            )}
        </div>
    )
}
