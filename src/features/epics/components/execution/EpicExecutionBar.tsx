"use client"

import type { ReactNode } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { BellRing, ChevronLeft, ChevronRight, CircleHelp, ListTodo, Pause, Play, RotateCcw, RotateCw, Settings2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"
import type { EpicExecutionState } from "@/lib/db/models/Epic"
import { ATTENTION_LABELS, type AttentionItem } from "../../execution/attention"
import { EPIC_EXECUTION_MODE_LABELS, EPIC_EXECUTION_STATE_LABELS } from "../../execution/constants"
import { configText, occupancyText, waitingReasons } from "../../execution/status"
import type { EpicExecutionDto } from "../../execution/types"
import type { GraphNodeDto } from "../../graph/types"
import type { GraphDialog } from "../../hooks/useGraphActions"
import { GraphTool } from "../graph/EpicGraphToolbar"
import { EXECUTION_BAR_CLASS } from "./execution-layout"

const STATE_DOTS: Record<EpicExecutionState, string> = { idle: "bg-muted-foreground", running: "bg-success", paused: "bg-warning" }

interface EpicExecutionBarProps {
    execution: EpicExecutionDto | undefined
    failed: boolean
    onRetry: () => void
    nodes: readonly GraphNodeDto[]
    attention: { items: readonly AttentionItem[]; index: number; step: (direction: 1 | -1) => AttentionItem | null }
    /** Rascunho aberto ou escolha em andamento: iniciar espera. */
    busy: boolean
    panelOpen: boolean
    onPanel: () => void
    onAttention: (item: AttentionItem) => void
    onDialog: (dialog: GraphDialog) => void
    onPick: () => void
}

function AttentionNav({ attention, onAttention }: Pick<EpicExecutionBarProps, "attention" | "onAttention">) {
    const { items, index, step } = attention
    if (!items.length) return null
    const current = items[index]
    const go = (direction: 1 | -1) => {
        const item = step(direction)
        if (item) onAttention(item)
    }
    return (
        <div role="group" aria-label="Precisa de mim" className="flex items-center rounded-md border border-warning/40 bg-warning/10 text-warning">
            <GraphTool label="Item anterior que precisa de mim" onClick={() => go(-1)}>
                <ChevronLeft className="h-4 w-4" aria-hidden />
            </GraphTool>
            <button type="button" className="flex h-8 items-center gap-1.5 whitespace-nowrap px-1 text-xs font-medium" title={current && `${ATTENTION_LABELS[current.kind]}: ${current.label}`} onClick={() => go(1)}>
                <BellRing className="h-3.5 w-3.5" aria-hidden /> Precisa de mim <span aria-live="polite">{index >= 0 ? `${index + 1}/${items.length}` : `(${items.length})`}</span>
            </button>
            <GraphTool label="Próximo item que precisa de mim" onClick={() => go(1)}>
                <ChevronRight className="h-4 w-4" aria-hidden />
            </GraphTool>
        </div>
    )
}

/** O primeiro motivo na linha; todos ao abrir. */
function Reasons({ reasons }: { reasons: readonly string[] }) {
    if (!reasons.length) return <span className="flex-1" />
    return (
        <Popover>
            <PopoverTrigger asChild>
                <button type="button" className="flex min-w-[12rem] flex-1 basis-0 items-center gap-1.5 rounded text-left text-xs text-muted-foreground hover:text-foreground" aria-label={`Por que está assim: ${reasons.join(" ")}`}>
                    <CircleHelp className="h-3.5 w-3.5 shrink-0" aria-hidden />
                    <AnimatePresence mode="wait" initial={false}>
                        <motion.span key={reasons[0]} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }} className="truncate">
                            {reasons[0]}
                        </motion.span>
                    </AnimatePresence>
                    {reasons.length > 1 && <span className="shrink-0 font-medium">+{reasons.length - 1}</span>}
                </button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-80 p-3">
                <ul aria-label="Situação do épico" className="space-y-2 text-sm">
                    {reasons.map((reason) => (
                        <li key={reason}>{reason}</li>
                    ))}
                </ul>
            </PopoverContent>
        </Popover>
    )
}

function BarButton({ icon, children, ...props }: { icon: ReactNode; variant?: "default" | "outline"; disabled?: boolean; title?: string; onClick: () => void; children: ReactNode }) {
    return (
        <Button type="button" size="sm" className="h-8" {...props}>
            {icon} {children}
        </Button>
    )
}

/** Execução do épico no alto do quadro: modo, estado, limite, por que está esperando e o que dá para fazer. */
export function EpicExecutionBar({ execution, failed, onRetry, nodes, attention, busy, panelOpen, onPanel, onAttention, onDialog, onPick }: EpicExecutionBarProps) {
    if (!execution)
        return (
            <div className={EXECUTION_BAR_CLASS}>
                {failed ? (
                    <p role="alert" className="flex items-center gap-2 text-xs text-warning">
                        Não foi possível ler a execução do épico.
                        <Button type="button" variant="outline" size="sm" className="h-8" onClick={onRetry}>
                            <RotateCw className="h-3.5 w-3.5" aria-hidden /> Tentar novamente
                        </Button>
                    </p>
                ) : (
                    <Skeleton role="status" aria-label="Carregando a execução" className="h-8 w-full" />
                )}
            </div>
        )
    const { mode, state, active, eligible } = execution
    const automatic = mode === "automatic"
    const reasons = waitingReasons({ execution, nodes, attention: attention.items.length })
    const startBlock = busy ? "Termine a edição ou a escolha em andamento" : undefined
    return (
        <div role="region" aria-label="Execução do épico" className={EXECUTION_BAR_CLASS}>
            <span className="flex items-center gap-1.5 text-xs font-medium" title={configText(execution)}>
                <span className={cn("h-2 w-2 shrink-0 rounded-full", active ? STATE_DOTS[state] : "bg-muted-foreground")} aria-hidden />
                <span role="status">
                    {EPIC_EXECUTION_MODE_LABELS[mode]}
                    {active && automatic && ` · ${EPIC_EXECUTION_STATE_LABELS[state]}`}
                </span>
            </span>
            {active && <span className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">{occupancyText(automatic ? execution : { ...execution, maxParallel: null })}</span>}
            <Reasons reasons={reasons} />
            <div className="flex flex-wrap items-center gap-1">
                <AttentionNav attention={attention} onAttention={onAttention} />
                <Button type="button" variant="ghost" size="sm" className={cn("h-8", panelOpen && "bg-primary/15 text-primary")} aria-pressed={panelOpen} onClick={onPanel}>
                    <ListTodo className="h-3.5 w-3.5" aria-hidden /> Próximas entregas
                </Button>
                <GraphTool label="Configurar a execução" onClick={() => onDialog({ type: "edit-epic" })}>
                    <Settings2 className="h-4 w-4" aria-hidden />
                </GraphTool>
                {active && mode !== "manual" && (
                    <BarButton variant={automatic ? "outline" : "default"} icon={<Play className="h-3.5 w-3.5" aria-hidden />} disabled={busy || !eligible.length} title={startBlock ?? (eligible.length ? undefined : "Nenhuma entrega disponível agora")} onClick={onPick}>
                        Iniciar disponíveis{eligible.length > 0 && ` (${eligible.length})`}
                    </BarButton>
                )}
                {active && automatic && state === "idle" && (
                    <BarButton icon={<Play className="h-3.5 w-3.5" aria-hidden />} disabled={busy} title={startBlock} onClick={() => onDialog({ type: "start-epic" })}>
                        Iniciar épico
                    </BarButton>
                )}
                {active && state === "running" && (
                    <BarButton variant="outline" icon={<Pause className="h-3.5 w-3.5" aria-hidden />} onClick={() => onDialog({ type: "pause-epic" })}>
                        Pausar
                    </BarButton>
                )}
                {active && automatic && state === "paused" && (
                    <BarButton icon={<Play className="h-3.5 w-3.5" aria-hidden />} disabled={busy} title={startBlock} onClick={() => onDialog({ type: "resume-epic" })}>
                        Retomar
                    </BarButton>
                )}
                {!active && (
                    <BarButton icon={<RotateCcw className="h-3.5 w-3.5" aria-hidden />} onClick={() => onDialog({ type: "reopen-epic" })}>
                        Retomar desenvolvimento
                    </BarButton>
                )}
            </div>
        </div>
    )
}
