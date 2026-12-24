"use client"

import { useCallback, useEffect, useRef } from "react"
import { useRouter } from "next/navigation"
import { workbenchPath } from "@/features/agentic/constants"
import { taskPath } from "@/features/tasks/constants"
import { epicGraphPath } from "../constants"
import type { GraphActionId } from "../graph/actions"
import type { EpicPanelTab } from "../graph/node-kinds"
import type { GraphNodeDto } from "../graph/types"

export type TaskNode = GraphNodeDto & { task: NonNullable<GraphNodeDto["task"]> }

/** Confirmações da execução do épico. `taskIds`: entregas escolhidas. */
export type ExecutionDialog = { type: "start-epic" | "resume-epic" | "pause-epic" } | { type: "start-tasks"; taskIds: string[] }

/** Diálogo aberto por uma ação do grafo. */
export type GraphDialog =
    | { type: "start" | "transfer" | "unlink" | "archive"; node: TaskNode }
    | { type: "create"; after: GraphNodeDto | null }
    | { type: "prerequisite"; node: GraphNodeDto }
    | { type: "link" | "edit-epic" | "conclude-epic" | "reopen-epic" }
    | ExecutionDialog
    | { type: "connect"; source: GraphNodeDto; target: GraphNodeDto }
    | { type: "review" }
    | { type: "discard" }

interface GraphActionsInput {
    nodes: readonly GraphNodeDto[]
    select: (node: GraphNodeDto, tab?: EpicPanelTab) => void
    openDialog: (dialog: GraphDialog) => void
    focusChain: (node: GraphNodeDto) => void
    syncEpic: () => void
}

const openOutside = (url: string | null | undefined) => {
    if (url) window.open(url, "_blank", "noopener,noreferrer")
}

/** O que cada ação do nó faz. A função devolvida não muda, para os cartões não redesenharem a cada leitura. */
export function useGraphActions(input: GraphActionsInput): (key: string, action: GraphActionId) => void {
    const router = useRouter()
    const run = (key: string, action: GraphActionId) => {
        const node = input.nodes.find((item) => item.key === key)
        if (!node) return
        const { task, workbench } = node
        switch (action) {
            case "edit-details":
                return input.select(node, "visao-geral")
            case "view-dependencies":
                return input.select(node, "dependencias")
            case "view-queue":
            case "view-error":
            case "view-delivery":
                return input.select(node, "desenvolvimento")
            case "view-history":
                return input.select(node, "historico")
            case "follow":
            case "review-plan":
            case "resolve":
            case "open-workbench":
            case "refine":
                return task ? router.push(workbenchPath(task.id)) : undefined
            case "open-task":
                return task ? router.push(taskPath(task)) : undefined
            case "open-epic":
                return node.epic ? router.push(epicGraphPath(node.epic, { task: task?.code })) : undefined
            case "open-preview":
                return openOutside(workbench?.previewUrl)
            case "open-pr":
                return openOutside(workbench?.pr?.url)
            case "open-issue":
                return openOutside(node.issue?.url)
            case "focus-chain":
                return input.focusChain(node)
            case "start":
            case "transfer":
            case "unlink":
            case "archive":
                return task ? input.openDialog({ type: action, node: { ...node, task } }) : undefined
            case "add-dependency":
                return input.openDialog({ type: "prerequisite", node })
            case "create-dependent":
                return input.openDialog({ type: "create", after: node.kind === "epic" ? null : node })
            case "link-existing":
                return input.openDialog({ type: "link" })
            case "edit-epic":
            case "conclude-epic":
            case "reopen-epic":
                return input.openDialog({ type: action })
            case "sync-epic":
                return input.syncEpic()
        }
    }
    const latest = useRef(run)
    useEffect(() => {
        latest.current = run
    })
    return useCallback((key, action) => latest.current(key, action), [])
}
