"use client"

import { useId } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { TaskDescription, TaskTechnicalSpec } from "@/features/tasks/components/detail/TaskDetailSections"
import { panelElementId, tabElementId, TaskDetailTabStrip } from "@/features/tasks/components/detail/TaskDetailTabStrip"
import type { ClienteTaskDetailDto } from "../../types"
import { ClienteAttachmentsSection } from "./ClienteAttachmentsSection"
import { ClienteCommentsSection } from "./ClienteCommentsSection"
import { PluginContribution } from "@/features/plugins/client/PluginContribution"
import { usePluginSource } from "@/features/plugins/client/PluginSourceContext"
import { usePluginSlotTabs, type PluginTabId } from "@/features/plugins/client/usePluginSlotTabs"

export type ClienteTaskTabId = "description" | "spec" | "attachments" | "comments" | PluginTabId

interface TabDef {
    id: Exclude<ClienteTaskTabId, PluginTabId>
    label: string
    count: ((task: ClienteTaskDetailDto) => number) | null
}

/** Só as abas que o cliente pode ver: sem Histórico nem Horas apontadas (dados internos). */
const TABS: readonly TabDef[] = [
    { id: "description", label: "Descrição", count: null },
    { id: "spec", label: "Especificação técnica", count: null },
    { id: "attachments", label: "Anexos", count: (task) => task.attachmentsCount },
    { id: "comments", label: "Comentários", count: (task) => task.comments.length },
]

function Section({ task, id }: { task: ClienteTaskDetailDto; id: Exclude<ClienteTaskTabId, PluginTabId> }) {
    if (id === "description") return <TaskDescription description={task.description} />
    if (id === "spec") return <TaskTechnicalSpec technicalSpec={task.technicalSpec} />
    if (id === "attachments") return <ClienteAttachmentsSection task={task} />
    return <ClienteCommentsSection taskId={task.id} comments={task.comments} />
}

/** Abas da página da tarefa do cliente (Descrição, Especificação técnica e Comentários) e as dos plugins do portal (slot `portal.task.panel`). */
export function ClienteTaskTabs({ task, value, onValueChange }: { task: ClienteTaskDetailDto; value: ClienteTaskTabId; onValueChange: (tab: ClienteTaskTabId) => void }) {
    const baseId = useId()
    const source = usePluginSource()
    const pluginTabs = usePluginSlotTabs("portal.task.panel")
    const pluginTab = pluginTabs.find((item) => item.id === value) ?? null
    const fixed = TABS.find((item) => item.id === value) ?? TABS[0]!
    const tabs: ReadonlyArray<{ id: ClienteTaskTabId; label: string; count: number | null }> = [
        ...TABS.map((item) => ({ id: item.id, label: item.label, count: item.count?.(task) ?? null })),
        ...pluginTabs.map((item) => ({ id: item.id, label: item.label, count: null })),
    ]
    return (
        <>
            <TaskDetailTabStrip tabs={tabs} value={value} onValueChange={onValueChange} baseId={baseId} indicatorId="cliente-task-detail-tab" />
            <AnimatePresence mode="wait" initial={false}>
                <motion.div
                    key={value}
                    id={panelElementId(baseId, value)}
                    role="tabpanel"
                    aria-labelledby={tabElementId(baseId, value)}
                    initial={{ opacity: 0, x: 10 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -10 }}
                    transition={{ duration: 0.18 }}
                >
                    {pluginTab ? (
                        <PluginContribution key={pluginTab.entry.revision} entry={pluginTab.entry} kind="slots" exportName={pluginTab.slot.export} props={{ taskId: task.id, clientId: source.clientId ?? "" }} />
                    ) : (
                        <Section task={task} id={fixed.id} />
                    )}
                </motion.div>
            </AnimatePresence>
        </>
    )
}
