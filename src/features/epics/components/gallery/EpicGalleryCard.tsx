"use client"

import Link from "next/link"
import { motion } from "framer-motion"
import { formatDistanceToNow } from "date-fns"
import { ptBR } from "date-fns/locale"
import { BellRing, CircleDot, Github, Loader2, Lock, type LucideIcon } from "lucide-react"
import { listItem } from "@/components/motion/presets"
import { AnimatedNumber } from "@/components/motion/AnimatedNumber"
import { cn } from "@/lib/utils"
import { formatDateTime } from "@/features/tasks/format"
import { epicGraphPath } from "../../constants"
import type { EpicGalleryItemDto } from "../../graph/types"
import { EpicBadge } from "../EpicBadge"
import { EpicProgressBar } from "../EpicProgressBar"
import { EpicSyncBadge } from "../EpicSyncBadge"
import { EpicMiniGraph } from "./EpicMiniGraph"
import { GALLERY_CARD_CLASS, GALLERY_COUNTERS_CLASS } from "./gallery-layout"

function Counter({ icon: Icon, label, value, tone }: { icon: LucideIcon; label: string; value: number; tone: string }) {
    return (
        <li className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <Icon className={cn("h-3.5 w-3.5 shrink-0", value > 0 ? tone : "opacity-50")} aria-hidden />
            <AnimatedNumber value={value} className={cn("font-mono font-semibold tabular-nums", value > 0 && tone)} />
            <span className="truncate">{label}</span>
        </li>
    )
}

/** Épico na galeria: miniatura do grafo, progresso e o que pede atenção. */
export function EpicGalleryCard({ epic }: { epic: EpicGalleryItemDto }) {
    const { progress } = epic
    const attentionSync = epic.sync !== "synced" && epic.sync !== "none"
    return (
        <motion.li variants={listItem} className={cn(GALLERY_CARD_CLASS, "relative transition-colors focus-within:ring-2 focus-within:ring-ring hover:bg-muted/30")} style={{ borderTopColor: epic.color }} data-testid={`epic-gallery-${epic.id}`}>
            <div className="border-b bg-background/40 px-2 py-1">
                <EpicMiniGraph graph={epic.graph} color={epic.color} />
            </div>
            <div className="flex flex-1 flex-col gap-3 p-4">
                <div className="flex min-w-0 items-center gap-2">
                    <EpicBadge epic={epic} />
                    {epic.status !== "active" && <span className="text-[11px] text-muted-foreground">{epic.status === "concluded" ? "Concluído" : "Arquivado"}</span>}
                    {attentionSync && <EpicSyncBadge state={epic.sync} className="ml-auto" />}
                </div>
                {/* O link cobre o cartão inteiro, com um só alvo de foco. */}
                <h2 className="line-clamp-2 min-h-10 text-sm font-semibold leading-5">
                    <Link href={epicGraphPath(epic)} className="outline-none after:absolute after:inset-0" title={epic.title}>
                        {epic.title}
                    </Link>
                </h2>
                <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                    <Github className="h-3.5 w-3.5 shrink-0" aria-hidden />
                    <span className="truncate">{epic.repo ?? epic.projectName ?? "Sem repositório"}</span>
                </p>
                <div className="space-y-1">
                    <EpicProgressBar progress={progress} color={epic.color} />
                    <p className="text-[11px] text-muted-foreground">
                        {progress.total === 0 ? "Nenhuma tarefa ainda" : `${progress.total} ${progress.total === 1 ? "tarefa" : "tarefas"}`}
                        {progress.percent !== null && ` · ${progress.percent}% concluído`}
                    </p>
                </div>
                <ul className={GALLERY_COUNTERS_CLASS} aria-label="Situação das tarefas do épico">
                    <Counter icon={Loader2} label={progress.active === 1 ? "mesa ativa" : "mesas ativas"} value={progress.active} tone="text-primary" />
                    <Counter icon={BellRing} label={epic.attention === 1 ? "espera você" : "esperam você"} value={epic.attention} tone="text-warning" />
                    <Counter icon={CircleDot} label={progress.available === 1 ? "disponível" : "disponíveis"} value={progress.available} tone="text-success" />
                    <Counter icon={Lock} label={progress.blocked === 1 ? "bloqueada" : "bloqueadas"} value={progress.blocked} tone="text-warning" />
                </ul>
                <p className="mt-auto text-[11px] text-muted-foreground" title={formatDateTime(epic.lastActivityAt)}>
                    {epic.lastActivityAt ? `Última atividade ${formatDistanceToNow(new Date(epic.lastActivityAt), { addSuffix: true, locale: ptBR })}` : "Sem atividade"}
                </p>
            </div>
        </motion.li>
    )
}
