"use client"

import { useCallback, useEffect, useRef } from "react"
import { api } from "@/lib/api"
import { GRAPH_METRICS_BATCH, GRAPH_METRICS_FLUSH_MS, shouldSample, type GraphMetric } from "../graph/metrics"

/** Junta as medições do grafo e envia em lotes. Uma falha aqui nunca aparece para a pessoa. */
export function useGraphMetrics(): (metric: GraphMetric) => void {
    const queue = useRef<GraphMetric[]>([])
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

    const flush = useCallback(() => {
        if (timer.current) clearTimeout(timer.current)
        timer.current = null
        const metrics = queue.current.splice(0)
        if (metrics.length) void api.post("/epics/graph-metrics", { metrics }).catch(() => undefined)
    }, [])

    useEffect(() => {
        const onHide = () => document.visibilityState === "hidden" && flush()
        document.addEventListener("visibilitychange", onHide)
        return () => {
            document.removeEventListener("visibilitychange", onHide)
            flush()
        }
    }, [flush])

    return useCallback(
        (metric) => {
            if (!shouldSample(metric, Math.random())) return
            queue.current.push(metric)
            if (queue.current.length >= GRAPH_METRICS_BATCH) flush()
            else timer.current ??= setTimeout(flush, GRAPH_METRICS_FLUSH_MS)
        },
        [flush],
    )
}
