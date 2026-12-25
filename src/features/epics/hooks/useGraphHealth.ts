"use client"

import { useMemo } from "react"
import { useOpenTelemetry } from "@/features/telemetry/hooks/useOpenTelemetry"
import { useEpicHealth } from "@/features/prognostic-agent/hooks/usePrognostic"
import type { GraphHealth } from "../components/graph/graph-store"
import { taskKey } from "../keys"

/** Saúde das entregas para os cartões; só é lida no modo Saúde. */
export function useGraphHealth(epicId: string, enabled: boolean) {
    const { data, error, isError, refetch, status } = useEpicHealth(epicId, enabled)
    useOpenTelemetry("epics.health.open", status, error, enabled)
    const health = useMemo<GraphHealth | null>(
        () => (enabled ? { status: data ? "ready" : isError ? "error" : "loading", byKey: new Map(data?.map((item) => [taskKey(item.taskId), item])) } : null),
        [enabled, data, isError],
    )
    return { health, failed: enabled && isError, retry: () => void refetch() }
}
