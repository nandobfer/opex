"use client"

import type { NodeProps } from "@xyflow/react"
import { motion } from "framer-motion"
import { Activity, CloudAlert, GitPullRequest, ListChecks, Split, TriangleAlert } from "lucide-react"
import { TaskPriorityIcon } from "@/features/tasks/components/TaskBadges"
import { TASK_PRIORITIES, TASK_PRIORITY_LABELS, type TaskPriority } from "@/features/tasks/constants"
import { cn } from "@/lib/utils"
import { SYNC_STATE_LABELS } from "../../constants"
import { primaryAction } from "../../graph/actions"
import { hasActiveWorkbench, nodeStateOf } from "../../graph/delivery-state"
import type { LinkCounts } from "../../graph/relations"
import type { GraphNodeDto } from "../../graph/types"
import { useGraphUi, useInteraction } from "./graph-store"
import { HealthCard, healthBorder, healthLabel } from "./HealthCard"
import type { CardNode } from "./flow-items"
import { TONE_CLASSES } from "./tones"
import { WorkbenchProgressBar, WorkbenchTime } from "./WorkbenchProgress"
import { FarContent, MenuButton, NodeShell, only, StateLabel } from "./NodeShell"

const isPriority = (value: string | null): value is TaskPriority => TASK_PRIORITIES.includes(value as TaskPriority)

/** A tarefa já existe, mas falta terminar a criação dela (a issue, por exemplo). */
export const UNFINISHED_CREATION = "A criação desta tarefa ainda não terminou"

const SYNC_WARNINGS = new Set(["error", "divergent"])

function Flags({ node, warning, originated }: { node: GraphNodeDto; warning: string | null; originated: boolean }) {
    const sync = SYNC_WARNINGS.has(node.sync) ? `GitHub: ${node.syncError ?? SYNC_STATE_LABELS[node.sync]}` : null
    return (
        <>
            {originated && (
                <span title="Nasceu de uma análise" className="relative z-10 text-info">
                    <Activity className="h-3.5 w-3.5" aria-hidden />
                    <span className="sr-only">Nasceu de uma análise</span>
                </span>
            )}
            {warning && (
                <span title={warning} className="relative z-10 text-warning">
                    <TriangleAlert className="h-3.5 w-3.5" aria-hidden />
                    <span className="sr-only">{warning}</span>
                </span>
            )}
            {sync && (
                <span title={sync} className="relative z-10 text-destructive">
                    <CloudAlert className="h-3.5 w-3.5" aria-hidden />
                    <span className="sr-only">{sync}</span>
                </span>
            )}
        </>
    )
}

const linksText = ({ done, total, unlocks }: LinkCounts) => [total && `${done} de ${total} pré-requisitos entregues`, unlocks && `libera ${unlocks}`].filter(Boolean).join(", ")

/** Pré-requisitos resolvidos e quantas tarefas esperam por esta. O leitor de tela recebe o mesmo no nome do cartão. */
function LinkStats({ done, total, unlocks, large }: LinkCounts & { large?: boolean }) {
    const icon = large ? "h-5 w-5" : "h-3 w-3"
    return (
        <span className={cn("flex min-w-0 items-center gap-2 tabular-nums text-muted-foreground [&>span]:relative [&>span]:z-10 [&>span]:flex [&>span]:items-center [&>span]:gap-1", large ? "text-base" : "text-[11px]")} aria-hidden>
            {total > 0 && (
                <span title={`${done} de ${total} pré-requisitos entregues`}>
                    <ListChecks className={icon} /> {done}/{total}
                </span>
            )}
            {unlocks > 0 && (
                <span title={`${unlocks === 1 ? "1 tarefa espera" : `${unlocks} tarefas esperam`} por esta`}>
                    <Split className={cn(icon, "rotate-90")} /> {unlocks}
                </span>
            )}
        </span>
    )
}

export function DeliveryNodeView({ id, data }: NodeProps<CardNode>) {
    const { store, runAction, readOnly, reducedMotion, health } = useGraphUi()
    const level = useInteraction(store, (current) => current.get().level)
    const editing = useInteraction(store, (current) => current.get().editing)
    const { node, rank, done, total, unlocks, critical, originated, unfinished } = data
    const picking = useInteraction(store, (current) => current.get().picking !== null)
    const links = { done, total, unlocks }
    const base = nodeStateOf(node)
    const state = unfinished ? { ...base, warning: [UNFINISHED_CREATION, base.warning].filter(Boolean).join(". ") } : base
    const workbench = hasActiveWorkbench(node) ? node.workbench : null
    const action = primaryAction(node)
    const pr = node.workbench?.pr ?? node.pr
    if (health) {
        const item = health.byKey.get(id)
        return (
            <NodeShell id={id} rank={rank} label={[`${node.label}: ${node.title}`, `Saúde: ${healthLabel(health, item)}`, item?.reason, unfinished && UNFINISHED_CREATION, originated && "Nasceu de uma análise"].filter(Boolean).join(". ")} className={healthBorder(item)} connectable={{ source: true, target: true }} critical={critical}>
                <HealthCard node={node} health={health} item={item} />
            </NodeShell>
        )
    }
    return (
        <NodeShell id={id} rank={rank} label={[`${node.label}: ${node.title}`, state.label, linksText(links), state.warning, originated && "Nasceu de uma análise"].filter(Boolean).join(". ")} className={TONE_CLASSES[state.tone].border} connectable={{ source: true, target: true }} critical={critical}>
            {level === "far" ? (
                <FarContent node={node} state={state} />
            ) : (
                <div className="pointer-events-none flex h-full flex-col justify-between p-2.5 [&_span[title]]:pointer-events-auto">
                    <div className="flex h-6 items-center gap-1.5 [&_button]:pointer-events-auto">
                        <span className={cn("truncate font-mono font-semibold text-primary", level === "medium" ? "text-lg" : "text-xs")}>{node.label}</span>
                        {isPriority(node.priority) && (
                            <span title={`Prioridade ${TASK_PRIORITY_LABELS[node.priority].toLowerCase()}`} className="relative z-10 shrink-0">
                                <TaskPriorityIcon priority={node.priority} />
                            </span>
                        )}
                        <span className="ml-auto flex shrink-0 items-center gap-1">
                            <Flags node={node} warning={state.warning} originated={originated} />
                            <MenuButton node={node} />
                        </span>
                    </div>
                    <p className={cn("font-medium", level === "medium" ? "line-clamp-2 text-lg leading-6" : "line-clamp-2 text-[13px] leading-[18px]")} title={node.title}>
                        {node.title}
                    </p>
                    {level === "near" && node.summary && <p className="truncate text-[11px] leading-4 text-muted-foreground">{node.summary}</p>}
                    <motion.div key={state.label} initial={reducedMotion ? false : { opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }} className="flex items-center justify-between gap-2">
                        <StateLabel state={state} className={level === "medium" ? "text-base [&_svg]:size-5" : undefined} />
                        {level === "near" && workbench && <WorkbenchTime workbench={workbench} />}
                    </motion.div>
                    {workbench ? <WorkbenchProgressBar workbench={workbench} className={level === "medium" ? "text-base" : undefined} /> : level === "medium" && <LinkStats {...links} large />}
                    {level === "near" && (
                        <div className="flex h-7 items-center justify-between gap-2">
                            <span className="flex min-w-0 items-center gap-2 text-[11px] text-muted-foreground">
                                <LinkStats {...links} />
                                {pr && (
                                    <span className="flex items-center gap-1">
                                        <GitPullRequest className="h-3 w-3 shrink-0" aria-hidden /> #{pr.number}
                                    </span>
                                )}
                            </span>
                            {action && !editing && !picking && !readOnly && (
                                <button
                                    type="button"
                                    tabIndex={-1}
                                    onClick={only(() => runAction(id, action.id))}
                                    className={cn(
                                        "nodrag nopan pointer-events-auto relative z-10 h-7 shrink-0 rounded-md border px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                        action.id === "start" || state.tone === "attention" || state.tone === "review" ? "border-primary bg-primary text-primary-foreground hover:bg-primary/90" : "bg-background hover:bg-muted",
                                    )}
                                >
                                    {action.label}
                                </button>
                            )}
                        </div>
                    )}
                </div>
            )}
        </NodeShell>
    )
}
