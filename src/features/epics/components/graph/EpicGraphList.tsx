"use client"

import { useMemo, useRef } from "react"
import { MoreHorizontal } from "lucide-react"
import { Button } from "@/components/ui/button"
import { VirtualStack } from "@/components/list/VirtualStack"
import { cn } from "@/lib/utils"
import { primaryAction } from "../../graph/actions"
import { isDraftNode } from "../../graph/draft"
import { nodeStateOf } from "../../graph/delivery-state"
import type { CycleGroup } from "../../graph/cycles"
import type { GraphLayout } from "../../graph/layout"
import { NO_EVOLUTION, originsByTask, type DiagnosticNode } from "../../graph/evolution"
import type { GraphEvolutionDto, GraphNodeDto } from "../../graph/types"
import { UNFINISHED_CREATION } from "./DeliveryNode"
import { CycleRow, DiagnosticRow } from "./DiagnosticRow"
import { healthBorder, healthLabel, healthVisual } from "./HealthCard"
import { PickMark, StateLabel, ToneLabel } from "./NodeShell"
import { pickStateOf, useGraphUi, useInteraction, type PickState } from "./graph-store"
import { TONE_CLASSES } from "./tones"

type Row = { type: "layer"; key: string; label: string; count: number } | { type: "node"; key: string; node: GraphNodeDto } | { type: "diagnostic"; key: string; item: DiagnosticNode } | { type: "cycle"; key: string; group: CycleGroup }

/** Linhas da lista: cada camada do grafo (ou onda) com as entregas dela, na ordem em que podem acontecer. */
export function listRows(nodes: readonly GraphNodeDto[], layout: GraphLayout, waves = false): Row[] {
    const layers = new Map<number, GraphNodeDto[]>()
    for (const node of nodes) {
        const box = layout.get(node.key)
        if (!box || node.kind === "epic") continue
        layers.set(box.rank, [...(layers.get(box.rank) ?? []), node])
    }
    return [...layers].sort(([a], [b]) => a - b).flatMap(([rank, members], index) => [
        { type: "layer" as const, key: `layer:${rank}`, label: waves ? (rank === 0 ? "Antes da onda 1" : `Onda ${rank}`) : index === 0 ? "Primeiras" : `Etapa ${index + 1}`, count: members.length },
        ...members.sort((a, b) => layout.get(a.key)!.y - layout.get(b.key)!.y).map((node) => ({ type: "node" as const, key: node.key, node })),
    ])
}

/** Os ciclos recolhidos e cada análise com as propostas dela logo abaixo. */
export function evolutionRows({ analyses, proposals }: GraphEvolutionDto, cycles: readonly CycleGroup[] = []): Row[] {
    if (!analyses.length && !cycles.length) return []
    return [
        { type: "layer", key: "layer:evolution", label: "Análises e propostas", count: analyses.length + proposals.length + cycles.length },
        ...cycles.map((group): Row => ({ type: "cycle", key: group.key, group })),
        ...analyses.flatMap((analysis): Row[] => [
            { type: "diagnostic", key: analysis.key, item: { kind: "analysis", key: analysis.key, analysis } },
            ...proposals.filter(({ analysisKey }) => analysisKey === analysis.key).map((proposal): Row => ({ type: "diagnostic", key: proposal.key, item: { kind: "proposal", key: proposal.key, proposal } })),
        ]),
    ]
}

function NodeRow({ node, critical, originated, unfinished, onSelect }: { node: GraphNodeDto; critical: boolean; originated: boolean; unfinished: boolean; onSelect: (key: string) => void }) {
    const { store, health, runAction, openMenu, readOnly } = useGraphUi()
    const selected = useInteraction(store, (current) => current.get().selected === node.key)
    const editing = useInteraction(store, (current) => current.get().editing)
    const pick = useInteraction<PickState>(store, (current) => pickStateOf(current.get().picking, node.key))
    const pressed = pick === "off" ? selected : pick === "chosen"
    const state = nodeStateOf(node)
    /** Só a entrega do épico tem saúde. */
    const healthy = node.kind === "delivery" ? health : null
    const item = healthy?.byKey.get(node.key)
    const label = healthy ? healthLabel(healthy, item) : state.label
    const action = readOnly || editing || pick !== "off" || isDraftNode(node.key) ? null : primaryAction(node)
    return (
        <div className={cn("relative mb-2 rounded-lg border bg-card p-3", healthy ? healthBorder(item) : TONE_CLASSES[state.tone].border, critical && "ring-2 ring-chart-3", pressed && "ring-2 ring-primary", pick === "unavailable" && "opacity-50")} data-list-node={node.key}>
            <button type="button" onClick={() => onSelect(node.key)} aria-pressed={pressed} aria-disabled={pick === "unavailable" || undefined} aria-label={`${node.label}: ${node.title}. ${label}`} className="absolute inset-0 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
            <div className="pointer-events-none space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                    {(pick === "available" || pick === "chosen") && <PickMark chosen={pick === "chosen"} className="shrink-0" />}
                    <span className="mr-auto truncate font-mono text-xs font-semibold text-primary">
                        {node.label}
                        {critical && <span className="ml-2 font-sans font-normal text-chart-3">caminho crítico</span>}
                        {node.kind === "external" && <span className="ml-2 font-sans font-normal text-muted-foreground">de fora do épico</span>}
                    </span>
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="pointer-events-auto relative z-10 -mr-1 h-9 w-9 shrink-0"
                        aria-label={`Ações de ${node.label}`}
                        aria-haspopup="menu"
                        onClick={(event) => {
                            const box = event.currentTarget.getBoundingClientRect()
                            openMenu(node.key, { x: box.left, y: box.bottom })
                        }}
                    >
                        <MoreHorizontal className="h-4 w-4" aria-hidden />
                    </Button>
                </div>
                <p className="break-words text-sm font-medium">{node.title}</p>
                <div className="flex items-center justify-between gap-2">
                    {healthy ? <ToneLabel icon={healthVisual(item).icon} tone={healthVisual(item).tone} label={label} spin={item?.state === "reassessing"} /> : <StateLabel state={state} />}
                    {action && (
                        <Button type="button" size="sm" variant={action.id === "start" ? "default" : "outline"} className="pointer-events-auto relative z-10 h-9 shrink-0" onClick={() => runAction(node.key, action.id)}>
                            {action.label}
                        </Button>
                    )}
                </div>
                {healthy && item && <p className="text-xs text-muted-foreground">{item.reason}</p>}
                {originated && <p className="text-xs text-info">Nasceu de uma análise</p>}
                {unfinished && <p className="text-xs text-warning">{UNFINISHED_CREATION}</p>}
                {state.warning && <p className="text-xs text-warning">{state.warning}</p>}
                {node.blockers.length > 0 && !node.concluded && <p className="text-xs text-muted-foreground">Espera por {node.blockers.map((item) => item.label).join(", ")}</p>}
            </div>
        </div>
    )
}

/** Alternativa ao canvas no celular. */
export function EpicGraphList({ nodes, layout, waves = false, critical = null, evolution = NO_EVOLUTION, cycles, onSelect }: { nodes: readonly GraphNodeDto[]; layout: GraphLayout; waves?: boolean; critical?: readonly string[] | null; evolution?: GraphEvolutionDto; cycles?: readonly CycleGroup[]; onSelect: (key: string) => void }) {
    const scrollRef = useRef<HTMLDivElement>(null)
    const rows = useMemo(() => [...listRows(nodes, layout, waves), ...evolutionRows(evolution, cycles)], [nodes, layout, waves, evolution, cycles])
    const origins = useMemo(() => originsByTask(evolution), [evolution])
    return (
        <div ref={scrollRef} className="absolute inset-0 overflow-y-auto p-3" data-testid="epic-graph-list">
            {rows.length === 0 && <p className="py-10 text-center text-sm text-muted-foreground">Este épico ainda não tem tarefas.</p>}
            <VirtualStack
                count={rows.length}
                scrollRef={scrollRef}
                getKey={(index) => rows[index]!.key}
                estimateSize={116}
                renderItem={(index) => {
                    const row = rows[index]!
                    if (row.type === "node") return <NodeRow node={row.node} critical={critical?.includes(row.node.key) ?? false} originated={origins.has(row.node.key)} unfinished={Boolean(origins.get(row.node.key)?.operationKey)} onSelect={onSelect} />
                    if (row.type === "cycle") return <CycleRow group={row.group} />
                    if (row.type === "diagnostic") return <DiagnosticRow item={row.item} onSelect={onSelect} />
                    return (
                        <h3 className="flex items-center gap-2 pb-2 pt-1 text-xs font-semibold text-muted-foreground">
                            {row.label} <span className="font-mono font-normal">{row.count}</span>
                        </h3>
                    )
                }}
            />
        </div>
    )
}
