"use client"

import { useEffect, useRef } from "react"
import type { TelemetryInteraction } from "@nandobfer/integracoes/telemetria/browser"
import { useTelemetry } from "@nandobfer/integracoes/telemetria/react"
import type { OpexTelemetryOperation } from "../catalog"

/** Mede de quando a área abre (`active`) até o conteúdo aparecer. Fechar antes conta como cancelamento. */
export function useOpenTelemetry(operation: OpexTelemetryOperation, state: "pending" | "success" | "error", error: unknown, active = true): void {
    const telemetry = useTelemetry()
    const interaction = useRef<TelemetryInteraction | null>(null)
    useEffect(() => {
        if (!active) return
        const started = telemetry.start(operation)
        interaction.current = started
        return () => started.cancel()
    }, [telemetry, operation, active])
    useEffect(() => {
        if (!active) return
        if (state === "success") interaction.current?.ok()
        if (state === "error") interaction.current?.error(error)
    }, [state, error, active])
}
