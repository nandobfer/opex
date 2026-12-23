"use client"

import Link from "next/link"
import { CheckCircle2, Workflow } from "lucide-react"
import { KANBAN_CARD_CLASS } from "@/features/tasks/components/board-layout"
import { taskPath } from "@/features/tasks/constants"
import { cn } from "@/lib/utils"
import { epicGraphPath } from "../../constants"
import type { EpicSummaryDto } from "../../types"
import { EpicCounters } from "../EpicCounters"
import { EpicProgressBar } from "../EpicProgressBar"
import { EpicSyncBadge } from "../EpicSyncBadge"

/** Card da tarefa principal, fixo no topo da coluna do épico. Não arrasta nem entra na seleção. */
export function EpicRootCard({ epic }: { epic: EpicSummaryDto }) {
    const { progress } = epic
    const attention = epic.sync !== "synced" && epic.sync !== "none"
    return (
        <div data-testid={`epic-root-${epic.id}`} style={{ borderColor: epic.color }} className={cn(KANBAN_CARD_CLASS, "relative mb-2 shrink-0 border-l-4 transition-colors hover:bg-muted/50")}>
            <div className="mb-1 flex items-center gap-1.5">
                <span className="font-mono text-[11px] font-semibold text-primary">{epic.code}</span>
                <span className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Épico</span>
                {attention && <EpicSyncBadge state={epic.sync} className="ml-auto" />}
                {/* Acima do link que cobre o card: os dois são irmãos, nunca um dentro do outro. */}
                <Link
                    href={epicGraphPath(epic)}
                    aria-label={`Ver o grafo do épico ${epic.code}`}
                    title="Ver o grafo"
                    className={cn("relative z-10 -my-1 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring", !attention && "ml-auto")}
                >
                    <Workflow className="h-3.5 w-3.5" aria-hidden />
                </Link>
            </div>
            <Link
                href={taskPath(epic)}
                aria-label={`Abrir o épico ${epic.code}: ${epic.title}`}
                title={epic.title}
                className="mb-2 line-clamp-2 text-xs font-semibold leading-snug outline-none after:absolute after:inset-0 after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-ring"
            >
                {epic.title}
            </Link>
            {progress.total > 0 ? <EpicProgressBar progress={progress} color={epic.color} /> : <span className="block text-[11px] text-muted-foreground">Nenhuma tarefa ainda</span>}
            <EpicCounters progress={progress} className="mt-1.5" />
            {progress.complete && epic.status === "active" && (
                <span className="mt-2 flex items-center gap-1 text-[11px] font-medium text-success">
                    <CheckCircle2 className="h-3 w-3" aria-hidden /> Tudo pronto: conclua o épico
                </span>
            )}
        </div>
    )
}
