"use client"

import { useMemo } from "react"
import { useQueries } from "@tanstack/react-query"
import { api, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import type { AiModelDto } from "@nandobfer/integracoes/modules/integrations/ia/ai/providers"
import { AI_QUERY_KEY, useAiProviderStatuses } from "@nandobfer/integracoes/modules/integrations/ia/features/ai/hooks/useAi"
import { fallbackProviderAllowed, type SentinelModelPart } from "../schemas"

/**
 * Catálogo dos fallbacks do Agente Sentinela (D12): os modelos de todos os provedores CONECTADOS e aceitos naquela
 * parte (redator: só texto; nota: JEV e texto; nunca o OpenCode de sessão). Cada opção tem o id `provedor/modelo`
 * e o nome "Modelo · Provedor", no formato do `FallbackModelsField`. Usa o mesmo cache das buscas de modelo
 * (`["ai", "models", provedor]`).
 */
export function useSentinelModelCatalog(part: SentinelModelPart): { data: AiModelDto[] | undefined; isLoading: boolean } {
    const { providers, isLoading: statusLoading } = useAiProviderStatuses(true)
    const allowed = providers.filter((provider) => provider.connected && fallbackProviderAllowed(part, provider.id))
    const results = useQueries({
        queries: allowed.map((provider) => ({
            queryKey: [AI_QUERY_KEY, "models", provider.id],
            queryFn: async () => unwrapApi((await api.get<ApiResponse<AiModelDto[]>>(`/ai/providers/${provider.id}/models`)).data),
            staleTime: 2 * 60_000,
            retry: false,
        })),
    })
    const isLoading = statusLoading || results.some((result) => result.isLoading)
    const signature = results.map((result) => result.dataUpdatedAt).join(",") + allowed.map((provider) => provider.id).join(",")
    const data = useMemo(
        () =>
            allowed.flatMap((provider, index) =>
                (results[index]?.data ?? []).map((model) => ({ ...model, id: `${provider.id}/${model.id}`, name: `${model.name} · ${provider.name}`, group: provider.name })),
            ),
        // eslint-disable-next-line react-hooks/exhaustive-deps -- `signature` resume os dados de `results`/`allowed`.
        [signature],
    )
    return { data: statusLoading ? undefined : data, isLoading }
}
