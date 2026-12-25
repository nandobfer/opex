"use client"

import type { ReactNode } from "react"
import { Activity, CheckCheck, ListChecks, Expand, Focus, GitBranch, Info, Map as MapIcon, Maximize2, Minimize2, Pencil, Play, RefreshCcw, Route, Search, Shrink } from "lucide-react"
import { Button } from "@/components/ui/button"
import { OptionTabs } from "@/components/ui/option-tabs"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { SearchPicker } from "@/components/ui/search-picker"
import { cn } from "@/lib/utils"
import type { GraphNodeDto } from "../../graph/types"
import { nodeStateOf } from "../../graph/delivery-state"
import type { EpicGraphView } from "../../graph/view-state"
import { EDGE_TONE_LABELS, type EdgeTone } from "./EpicGraphEdge"
import { StateLabel } from "./NodeShell"

interface ToolProps {
    label: string
    onClick?: () => void
    pressed?: boolean
    disabled?: boolean
    className?: string
    children: ReactNode
}

export function GraphTool({ label, onClick, pressed, disabled, className, children }: ToolProps) {
    return (
        <Button type="button" variant="ghost" size="icon" className={cn("h-8 w-8 shrink-0", pressed && "bg-primary/15 text-primary", className)} aria-label={label} title={label} aria-pressed={pressed} disabled={disabled} onClick={onClick}>
            {children}
        </Button>
    )
}

const LEGEND: { tone: EdgeTone; className: string; dash?: string }[] = [
    { tone: "pending", className: "stroke-warning", dash: "7 4" },
    { tone: "satisfied", className: "stroke-success" },
    { tone: "exception", className: "stroke-primary", dash: "8 3 2 3" },
    { tone: "membership", className: "stroke-border", dash: "2 5" },
    { tone: "scope", className: "stroke-muted-foreground", dash: "1 5" },
    { tone: "proposal", className: "stroke-info", dash: "5 5" },
    { tone: "origin", className: "stroke-info" },
]

function Legend() {
    return (
        <Popover>
            <PopoverTrigger asChild>
                <Button type="button" variant="ghost" size="icon" className="h-8 w-8 shrink-0" aria-label="Legenda das ligações" title="Legenda das ligações">
                    <Info className="h-4 w-4" aria-hidden />
                </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-64 space-y-2 p-3 text-xs">
                {LEGEND.map(({ tone, className, dash }) => (
                    <p key={tone} className="flex items-center gap-2">
                        <svg viewBox="0 0 40 6" className="h-1.5 w-10 shrink-0" aria-hidden>
                            <line x1="0" y1="3" x2="40" y2="3" strokeWidth="2" strokeDasharray={dash} className={className} />
                        </svg>
                        {EDGE_TONE_LABELS[tone]}
                    </p>
                ))}
                <p className="border-t pt-2 text-muted-foreground">A seta sai de quem vem antes. Traço apagado: a ordem já é garantida por outro caminho. As ligações das análises não seguram nenhuma entrega.</p>
            </PopoverContent>
        </Popover>
    )
}

interface EpicGraphToolbarProps {
    nodes: readonly GraphNodeDto[]
    view: EpicGraphView
    onView: (change: Partial<EpicGraphView>) => void
    running: number
    /** Terminadas que podem ser recolhidas. */
    collapsible: number
    /** Ciclos de evolução encerrados; ausente = nada a recolher nesta organização. */
    cycles?: { count: number; collapsed: boolean; onToggle: () => void }
    maximized: boolean
    /** `null` = o navegador não oferece tela cheia (ex.: iPhone). */
    fullscreen: boolean | null
    editing: boolean
    /** Motivo de não editar; `null` = pode; `false` = sem edição nesta tela. */
    editBlock: string | null | false
    onPick: (node: GraphNodeDto) => void
    onFit: () => void
    onRunning: () => void
    onMaximize: () => void
    onFullscreen: () => void
    onEdit: () => void
    /** Abre a nova análise; ausente = sem análise nesta tela. */
    onAnalyze?: () => void
    /** Propostas à espera de decisão. */
    proposals: number
    onPickProposals: () => void
}

const ARRANGEMENTS = [
    { value: "dependencies" as const, label: "Dependências" },
    { value: "waves" as const, label: "Ondas" },
]

const MODES = [
    { value: "development" as const, label: "Desenvolvimento" },
    { value: "health" as const, label: "Saúde" },
]

const SEARCH_KEYS = ["label", "title"]

/** Controles do canvas. Quebra em linhas quando o quadro é estreito. */
export function EpicGraphToolbar({ nodes, view, onView, running, collapsible, cycles, maximized, fullscreen, editing, editBlock, onPick, onFit, onRunning, onMaximize, onFullscreen, onEdit, onAnalyze, proposals, onPickProposals }: EpicGraphToolbarProps) {
    return (
        <div role="toolbar" aria-label="Controles do grafo" className="flex flex-wrap items-center gap-1 border-b bg-card px-2 py-1.5">
            <SearchPicker
                trigger={
                    <Button type="button" variant="outline" size="sm" className="mr-auto h-8 min-w-0 gap-2 bg-transparent font-normal text-muted-foreground">
                        <Search className="h-3.5 w-3.5" aria-hidden /> Buscar no épico
                    </Button>
                }
                items={nodes}
                getKey={(node) => node.key}
                searchKeys={SEARCH_KEYS}
                renderItem={(node) => (
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="flex items-center justify-between gap-2">
                            <span className="truncate font-mono text-xs font-semibold text-primary">{node.label}</span>
                            {node.kind !== "epic" && <StateLabel state={nodeStateOf(node)} className="text-[11px]" />}
                        </span>
                        <span className="truncate text-xs">{node.title}</span>
                    </span>
                )}
                onPick={onPick}
                placeholder="Código ou título"
                searchLabel="Buscar tarefa no épico"
                listLabel="Tarefas do épico"
                emptyText="Nenhuma tarefa"
                emptySearchText="Nenhuma tarefa encontrada"
                contentClassName="w-80"
            />
            {onAnalyze && <OptionTabs aria-label="O que os cartões mostram" size="xs" className="w-60" options={MODES} value={view.mode} onChange={(mode) => onView({ mode })} />}
            <OptionTabs aria-label="Organização do grafo" size="xs" className="w-48" options={ARRANGEMENTS} value={view.arrangement} onChange={(arrangement) => onView({ arrangement })} />
            <GraphTool label={view.criticalPath ? "Tirar o destaque do caminho crítico" : "Destacar o caminho crítico"} pressed={view.criticalPath} onClick={() => onView({ criticalPath: !view.criticalPath })}>
                <Route className="h-4 w-4" aria-hidden />
            </GraphTool>
            <GraphTool label={view.focusMode === "chain" ? "Destacar só as ligações diretas" : "Destacar a cadeia inteira"} pressed={view.focusMode === "chain"} onClick={() => onView({ focusMode: view.focusMode === "chain" ? "direct" : "chain" })}>
                <GitBranch className="h-4 w-4" aria-hidden />
            </GraphTool>
            <GraphTool label={running ? `Focar em execução (${running})` : "Nenhuma mesa em execução"} disabled={!running} onClick={onRunning}>
                <Play className="h-4 w-4" aria-hidden />
            </GraphTool>
            <GraphTool label={view.collapseDone ? "Mostrar terminadas" : "Recolher terminadas"} pressed={view.collapseDone} disabled={editing || (!view.collapseDone && collapsible < 2)} onClick={() => onView({ collapseDone: !view.collapseDone })}>
                <CheckCheck className="h-4 w-4" aria-hidden />
            </GraphTool>
            {cycles && cycles.count > 0 && (
                <GraphTool label={cycles.collapsed ? "Mostrar ciclos encerrados" : "Recolher ciclos encerrados"} pressed={cycles.collapsed} disabled={editing} onClick={cycles.onToggle}>
                    <RefreshCcw className="h-4 w-4" aria-hidden />
                </GraphTool>
            )}
            <GraphTool label={view.minimap ? "Ocultar minimapa" : "Mostrar minimapa"} pressed={view.minimap} onClick={() => onView({ minimap: !view.minimap })} className="hidden md:inline-flex">
                <MapIcon className="h-4 w-4" aria-hidden />
            </GraphTool>
            <GraphTool label="Ajustar à visão" onClick={onFit}>
                <Focus className="h-4 w-4" aria-hidden />
            </GraphTool>
            <Legend />
            <GraphTool label={maximized ? "Restaurar tamanho" : "Maximizar"} pressed={maximized} disabled={fullscreen === true} onClick={onMaximize}>
                {maximized ? <Minimize2 className="h-4 w-4" aria-hidden /> : <Maximize2 className="h-4 w-4" aria-hidden />}
            </GraphTool>
            {fullscreen !== null && (
                <GraphTool label={fullscreen ? "Sair da tela cheia" : "Tela cheia"} pressed={fullscreen} onClick={onFullscreen}>
                    {fullscreen ? <Shrink className="h-4 w-4" aria-hidden /> : <Expand className="h-4 w-4" aria-hidden />}
                </GraphTool>
            )}
            {onAnalyze && !editing && proposals > 0 && (
                <Button type="button" variant="outline" size="sm" className="h-8" title="Escolher propostas para aprovar juntas" onClick={onPickProposals}>
                    <ListChecks className="h-3.5 w-3.5" aria-hidden /> Propostas ({proposals})
                </Button>
            )}
            {onAnalyze && !editing && (
                <Button type="button" variant="outline" size="sm" className="h-8" onClick={onAnalyze}>
                    <Activity className="h-3.5 w-3.5" aria-hidden /> Analisar
                </Button>
            )}
            {editBlock !== false && !editing && (
                <Button type="button" variant="outline" size="sm" className="h-8" disabled={editBlock !== null} title={editBlock ?? undefined} onClick={onEdit}>
                    <Pencil className="h-3.5 w-3.5" aria-hidden /> Editar estrutura
                </Button>
            )}
        </div>
    )
}
