"use client"

import { useEffect } from "react"
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import type { TelemetryEnvironment } from "@nandobfer/integracoes/telemetria"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import { appChannel } from "@/lib/pusher/channel-names"
import { acquireChannel, isPusherClientAvailable, releaseChannel } from "@/lib/pusher/client"
import { OBSERVABILITY_UPDATED_EVENT } from "@/features/observability/constants"
import type { ObservabilityUpdatedEvent } from "@/features/observability/types"
import { TELEMETRY_CONFIG_KEY, TELEMETRY_CONFIG_UPDATED_EVENT, TELEMETRY_QUERY_KEY, TELEMETRY_UPDATED_EVENT } from "../constants"
import type { TelemetryConfigDto, TelemetryCoverageDto, TelemetryDiagnosticsDto } from "../types"

const COVERAGE_KEY = [TELEMETRY_QUERY_KEY, "coverage"] as const
const DIAGNOSTICS_KEY = [TELEMETRY_QUERY_KEY, "diagnostics"] as const

const read = async <T,>(url: string, params?: Record<string, string>) => unwrapApi((await api.get<ApiResponse<T>>(url, { params })).data)

/** Coleta em vigor. O valor do servidor vale desde o primeiro render e é conferido ao carregar a página. */
export const useTelemetryConfig = (initial: TelemetryConfigDto) =>
    useQuery({
        queryKey: TELEMETRY_CONFIG_KEY,
        queryFn: () => read<TelemetryConfigDto>("/telemetry/config"),
        initialData: initial,
        initialDataUpdatedAt: 0,
        refetchOnWindowFocus: true,
        retry: false,
    })

/** `undefined` = o ambiente deste processo. */
export const useTelemetryDiagnostics = (environment: TelemetryEnvironment | undefined) =>
    useQuery({
        queryKey: [...DIAGNOSTICS_KEY, environment ?? "current"],
        queryFn: () => read<TelemetryDiagnosticsDto>("/telemetry/diagnostics", environment && { environment }),
        placeholderData: keepPreviousData,
    })

export const useTelemetryCoverage = () => useQuery({ queryKey: COVERAGE_KEY, queryFn: () => read<TelemetryCoverageDto>("/telemetry/coverage") })

/** "Verificar agora": consulta o Prometheus e o Umami e relê o diagnóstico. */
export function useVerifyTelemetry() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: async () => unwrapApi((await api.post<ApiResponse<TelemetryCoverageDto>>("/telemetry/verify")).data),
        onSuccess: (coverage) => {
            queryClient.setQueryData(COVERAGE_KEY, coverage)
            void queryClient.invalidateQueries({ queryKey: DIAGNOSTICS_KEY })
            if (coverage.sources.every(({ state }) => state === "receiving")) toast.success("Fontes verificadas")
            else toast.warning("Verificação concluída com pendências", { description: "Veja o motivo em cada fonte." })
        },
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível verificar as fontes")),
    })
}

/** Relê a configuração quando ela muda em outra aba e, com `data`, também o diagnóstico a cada gravação. */
export function useTelemetryRealtime({ data = false }: { data?: boolean } = {}): void {
    const queryClient = useQueryClient()
    useEffect(() => {
        if (!isPusherClientAvailable()) return
        const name = appChannel()
        const channel = acquireChannel(name)
        const onConfig = () => void queryClient.invalidateQueries({ queryKey: [TELEMETRY_QUERY_KEY] })
        const onData = () => {
            void queryClient.invalidateQueries({ queryKey: DIAGNOSTICS_KEY })
            void queryClient.invalidateQueries({ queryKey: COVERAGE_KEY })
        }
        channel.bind(TELEMETRY_CONFIG_UPDATED_EVENT, onConfig)
        // A cobertura lista os projetos do cadastro da observabilidade.
        const onProject = (event: ObservabilityUpdatedEvent) => {
            if (event?.part === "project") void queryClient.invalidateQueries({ queryKey: COVERAGE_KEY })
        }
        if (data) {
            channel.bind(TELEMETRY_UPDATED_EVENT, onData)
            channel.bind(OBSERVABILITY_UPDATED_EVENT, onProject)
        }
        return () => {
            channel.unbind(TELEMETRY_CONFIG_UPDATED_EVENT, onConfig)
            if (data) {
                channel.unbind(TELEMETRY_UPDATED_EVENT, onData)
                channel.unbind(OBSERVABILITY_UPDATED_EVENT, onProject)
            }
            releaseChannel(name)
        }
    }, [queryClient, data])
}
