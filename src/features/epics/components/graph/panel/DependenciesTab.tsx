"use client"

import Link from "next/link"
import { AnimatePresence, motion } from "framer-motion"
import { ArrowRight, Plus, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { taskPath } from "@/features/tasks/constants"
import { cn } from "@/lib/utils"
import { epicGraphPath } from "../../../constants"
import { nodeStateOf } from "../../../graph/delivery-state"
import { dependencyEdges, isEditableLink } from "../../../graph/relations"
import type { GraphEdgeDto, GraphNodeDto } from "../../../graph/types"
import { EpicSyncBadge } from "../../EpicSyncBadge"
import { EDGE_TONE_LABELS, edgeTone } from "../EpicGraphEdge"
import { StateLabel } from "../NodeShell"

interface DependenciesTabProps {
    node: GraphNodeDto
    nodes: readonly GraphNodeDto[]
    edges: readonly GraphEdgeDto[]
    editing: boolean
    /** Leva a seleção e a câmera ao outro nó. */
    onNavigate: (key: string) => void
    onRemove: (edgeId: string) => void
    /** `null` = o nó não aceita pré-requisito agora. */
    onAdd: (() => void) | null
}

interface Relation {
    edge: GraphEdgeDto
    other: GraphNodeDto
    /** `false`: a dependente é de fora do épico e a ligação é alterada no lugar dela (`owner`). */
    editable: boolean
    owner: { href: string; label: string } | null
}

/** Onde os pré-requisitos de uma tarefa de fora são editados. */
function ownerLink({ task, epic }: GraphNodeDto): Relation["owner"] {
    if (!task) return null
    return epic ? { href: epicGraphPath(epic, { task: task.code, tab: "dependencias" }), label: `Alterar no épico ${epic.code}` } : { href: taskPath(task), label: `Alterar em ${task.code}` }
}

function RelationList({ title, empty, relations, editing, onNavigate, onRemove }: { title: string; empty: string; relations: Relation[] } & Pick<DependenciesTabProps, "editing" | "onNavigate" | "onRemove">) {
    return (
        <section className="space-y-2">
            <h3 className="text-xs font-semibold text-muted-foreground">
                {title} <span className="font-mono font-normal">{relations.length}</span>
            </h3>
            {relations.length === 0 && <p className="text-sm text-muted-foreground">{empty}</p>}
            <ul className="space-y-2">
                <AnimatePresence initial={false}>
                    {relations.map(({ edge, other, editable, owner }) => (
                        <motion.li key={edge.id} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }} className="flex flex-wrap items-start gap-1 rounded-md border bg-card">
                            <button type="button" onClick={() => onNavigate(other.key)} className="group min-w-0 flex-1 space-y-1 rounded-md p-2.5 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                                <span className="flex items-center justify-between gap-2">
                                    <span className="truncate font-mono text-xs font-semibold text-primary">{other.label}</span>
                                    <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden />
                                </span>
                                <span className="block break-words text-sm">{other.title}</span>
                                <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                                    <StateLabel state={nodeStateOf(other)} />
                                    <span className={cn(edge.satisfied ? "text-success" : "text-warning")}>{EDGE_TONE_LABELS[edgeTone(edge)]}</span>
                                    {edge.sync !== "synced" && edge.sync !== "none" && <EpicSyncBadge state={edge.sync} error={edge.syncError} />}
                                </span>
                                {!edge.satisfied && edge.message && <span className="block text-xs text-muted-foreground">{edge.message}</span>}
                                {edge.exception && <span className="block text-xs text-muted-foreground">Exceção: {edge.exception.reason}</span>}
                            </button>
                            {editing && editable && (
                                <Button type="button" variant="ghost" size="icon" className="m-1 h-9 w-9 shrink-0" aria-label={`Remover a ligação com ${other.label}`} onClick={() => onRemove(edge.id)}>
                                    <X className="h-4 w-4" aria-hidden />
                                </Button>
                            )}
                            {editing && owner && (
                                <Link href={owner.href} className="w-full rounded-b-md border-t px-2.5 py-2 text-xs font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                                    {owner.label}
                                </Link>
                            )}
                        </motion.li>
                    ))}
                </AnimatePresence>
            </ul>
        </section>
    )
}

/** Relações do nó nos dois sentidos; cada linha leva ao outro cartão. */
export function DependenciesTab({ node, nodes, edges, editing, onNavigate, onRemove, onAdd }: DependenciesTabProps) {
    const byKey = new Map(nodes.map((item) => [item.key, item]))
    const links = dependencyEdges(edges)
    const relation = (edge: GraphEdgeDto, key: string): Relation[] => {
        const other = byKey.get(key)
        const editable = isEditableLink(edge.type, byKey.get(edge.target))
        return other ? [{ edge, other, editable, owner: editable ? null : ownerLink(other) }] : []
    }
    const shared = { editing, onNavigate, onRemove }
    return (
        <div className="space-y-5">
            {node.kind === "delivery" && <RelationList title="Depende de" empty="Nenhum pré-requisito: pode começar." relations={links.filter((edge) => edge.target === node.key).flatMap((edge) => relation(edge, edge.source))} {...shared} />}
            {node.kind === "epic" ? (
                <RelationList title="Começam o épico" empty="Nenhuma tarefa no épico." relations={edges.filter((edge) => edge.source === node.key).flatMap((edge) => relation(edge, edge.target))} {...shared} editing={false} />
            ) : (
                <RelationList title="Desbloqueia" empty="Nenhuma tarefa espera por esta." relations={links.filter((edge) => edge.source === node.key).flatMap((edge) => relation(edge, edge.target))} {...shared} />
            )}
            {onAdd && (
                <Button type="button" variant="outline" size="sm" className="w-full" onClick={onAdd}>
                    <Plus className="h-4 w-4" aria-hidden /> Adicionar pré-requisito
                </Button>
            )}
        </div>
    )
}
