"use client"

import { useId, type ComponentType, type ReactNode } from "react"
import { AnimatePresence, motion } from "framer-motion"
import type { TaskDetailDto } from "../../types"
import { TaskAttachmentsTab } from "../../attachments/components/TaskAttachmentsTab"
import { CommentsSection, DescriptionSection, HistorySection, TechnicalSpecSection, TimeLogsSection } from "./TaskDetailSections"
import { panelElementId, tabElementId, TaskDetailTabStrip } from "./TaskDetailTabStrip"
import { PluginContribution } from "@/features/plugins/client/PluginContribution"
import { usePluginSlotTabs } from "@/features/plugins/client/usePluginSlotTabs"

/** Abas fixas mais as abas de plugins (slot `task.panel`, OPE-172): `plugin:{id}:{export}`. */
export type TaskDetailTabId = "description" | "spec" | "attachments" | "comments" | "history" | "time" | "observability" | `plugin:${string}`

interface TabDef {
    id: TaskDetailTabId
    label: string
    Component: ComponentType<{ task: TaskDetailDto }>
    count: ((task: TaskDetailDto) => number) | null
}

/** Aba que só a página do dono acrescenta; o portal usa as mesmas abas sem ela. */
export interface TaskExtraTab {
    id: TaskDetailTabId
    label: string
    content: ReactNode
}

const TABS: readonly TabDef[] = [
    { id: "description", label: "Descrição", Component: DescriptionSection, count: null },
    { id: "spec", label: "Especificação técnica", Component: TechnicalSpecSection, count: null },
    { id: "attachments", label: "Anexos", Component: TaskAttachmentsTab, count: (task) => task.attachmentsCount },
    { id: "comments", label: "Comentários", Component: CommentsSection, count: (task) => task.comments.length },
    { id: "history", label: "Histórico", Component: HistorySection, count: (task) => task.history.length },
    { id: "time", label: "Horas", Component: TimeLogsSection, count: (task) => task.timeLogs.length },
]

/** Abas da página da tarefa. A seção ativa é renderizada como **componente** (nunca chamada como
 * função), para que cada aba tenha o próprio escopo de hooks. O controle da aba é do pai, para
 * preservar a aba selecionada ao alternar entre visão e edição. `specSlot` é renderizado abaixo da
 * especificação quando a aba "Especificação técnica" está ativa (painel do refinamento). `extraTabs` entram depois das fixas. */
export function TaskDetailTabs({ task, value, onValueChange, specSlot, extraTabs = [] }: { task: TaskDetailDto; value: TaskDetailTabId; onValueChange: (tab: TaskDetailTabId) => void; specSlot?: ReactNode; extraTabs?: readonly TaskExtraTab[] }) {
    const baseId = useId()
    const pluginTabs = usePluginSlotTabs("task.panel")
    const pluginTab = pluginTabs.find((item) => item.id === value) ?? null
    const extraTab = extraTabs.find((item) => item.id === value) ?? null
    const active = pluginTab || extraTab ? null : (TABS.find((item) => item.id === value) ?? TABS[0])
    const Section = active?.Component ?? null
    const pluginTask = { id: task.id, code: task.code, title: task.title, taskType: task.taskType, projectId: task.project?.id ?? null }
    const tabs = [...TABS.map(({ id, label, count }) => ({ id, label, count: count?.(task) })), ...extraTabs, ...pluginTabs]

    return (
        <>
            <TaskDetailTabStrip tabs={tabs} value={value} onValueChange={onValueChange} baseId={baseId} indicatorId="task-detail-tab" />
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
                    {Section && <Section task={task} />}
                    {active?.id === "spec" && specSlot}
                    {extraTab?.content}
                    {pluginTab && <PluginContribution key={pluginTab.entry.revision} entry={pluginTab.entry} kind="slots" exportName={pluginTab.slot.export} props={{ task: pluginTask }} />}
                </motion.div>
            </AnimatePresence>
        </>
    )
}
