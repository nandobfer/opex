"use client"

import { useEffect, type ReactNode } from "react"
import { usePathname } from "next/navigation"
import { TelemetryProvider, useTelemetryClient } from "@nandobfer/integracoes/telemetria/react"
import { AdminAnalytics } from "@/features/layout/components/AdminAnalytics"
import { withBasePath } from "@/lib/base-path"
import { TELEMETRY_CATALOG, telemetryPageScope } from "../catalog"
import { useTelemetryConfig, useTelemetryRealtime } from "../hooks/useTelemetryData"
import type { TelemetryConfigDto } from "../types"

interface OpexTelemetryProviderProps {
    initial: TelemetryConfigDto
    /** Fim da sessão do dono, em ms, quando o Umami pode ser usado (produção); senão `null`. */
    analyticsUntil: number | null
    children: ReactNode
}

/** Coleta do navegador no app do dono: envia as medições ao servidor do Opex e liga o Umami em produção. */
export function OpexTelemetryProvider({ initial, analyticsUntil, children }: OpexTelemetryProviderProps) {
    const { data: config, dataUpdatedAt } = useTelemetryConfig(initial)
    const { enabled, sampleRate } = config
    useTelemetryRealtime()
    const client = useTelemetryClient({
        catalog: TELEMETRY_CATALOG,
        endpoint: withBasePath("/api/telemetry"),
        release: { version: process.env.APP_VERSION ?? null, buildId: process.env.APP_BUILD_ID ?? null },
        enabled,
        sampleRate,
    })
    // A resposta de um envio também desliga o cliente: toda releitura reaplica a configuração, mesmo com o valor igual.
    useEffect(() => client.configure({ enabled, sampleRate }), [client, enabled, sampleRate, dataUpdatedAt])

    const pathname = usePathname()
    useEffect(() => () => client.releaseScope(telemetryPageScope(pathname)), [client, pathname])

    return (
        <TelemetryProvider client={client}>
            {analyticsUntil !== null && enabled && <AdminAnalytics expiresAt={analyticsUntil} />}
            {children}
        </TelemetryProvider>
    )
}
