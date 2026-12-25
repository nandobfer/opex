"use client"

import Link from "next/link"
import { ArrowLeft, GitCompareArrows } from "lucide-react"
import { Button } from "@/components/ui/button"
import { taskPath } from "@/features/tasks/constants"
import { EPIC_GALLERY_PATH } from "../../constants"
import type { EpicGraphDto } from "../../graph/types"
import { EpicCounters } from "../EpicCounters"
import { EpicProgressBar } from "../EpicProgressBar"
import { EpicStateBadges } from "../EpicStateBadges"
import { EpicSyncBadge } from "../EpicSyncBadge"
import { EpicSwitcher } from "./EpicSwitcher"
import { GRAPH_HEADER_CLASS } from "./graph-layout-classes"

/** Volta à galeria, épico e progresso. */
export function EpicGraphHeader({ graph, readOnly }: { graph: EpicGraphDto; readOnly: boolean }) {
    const { epic, divergences } = graph
    return (
        <header className={GRAPH_HEADER_CLASS}>
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <Button asChild variant="ghost" size="sm" className="-ml-2 h-8 shrink-0">
                    <Link href={EPIC_GALLERY_PATH}>
                        <ArrowLeft aria-hidden /> Épicos
                    </Link>
                </Button>
                <h1 className="min-w-0 break-words text-lg font-semibold leading-tight">
                    {readOnly ? (
                        <>
                            <span className="font-mono text-sm text-primary">{epic.code}</span> {epic.title}
                        </>
                    ) : (
                        <Link href={taskPath(epic)} className="hover:underline">
                            <span className="font-mono text-sm text-primary">{epic.code}</span> {epic.title}
                        </Link>
                    )}
                </h1>
                {!readOnly && <EpicSwitcher epicId={epic.id} />}
                {readOnly ? <span className="text-xs text-muted-foreground">Dados de demonstração</span> : (
                    <>
                        <EpicStateBadges epic={epic} />
                        <EpicSyncBadge state={epic.sync} />
                    </>
                )}
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <EpicProgressBar progress={epic.progress} color={epic.color} className="min-w-[180px] flex-1" />
                <EpicCounters progress={epic.progress} />
            </div>
            {divergences.length > 0 && (
                <p className="flex flex-wrap items-center gap-1.5 text-xs text-warning">
                    <GitCompareArrows className="h-3.5 w-3.5 shrink-0" aria-hidden />
                    {divergences.length === 1 ? "Uma diferença com o GitHub espera a sua decisão." : `${divergences.length} diferenças com o GitHub esperam a sua decisão.`}
                    <Link href={taskPath(epic)} className="font-medium text-primary hover:underline">
                        Resolver na página do épico
                    </Link>
                </p>
            )}
        </header>
    )
}
