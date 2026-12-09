"use client"

import { createContext, useContext, type ReactNode } from "react"
import { api, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import { ENVIRONMENTS_QUERY_KEY } from "../constants"
import type { EnvironmentDeployInfoDto, EnvironmentDeploySummaryDto, PortalDeployInfoDto, PortalDeploySummaryDto } from "../types"

/**
 * Fonte dos dados do modal do deploy, do histórico e dos logs do ambiente (OPE-265): o dono usa as rotas de
 * `/api/environments` (padrão) e o portal do cliente injeta as de `/api/cliente/ambientes`, com as chaves dele.
 */
export interface EnvironmentDeploysApi {
    /** Chave do resumo de um deploy (o tempo real do módulo invalida pelo prefixo). */
    deployKey: (deployId: string | null) => readonly unknown[]
    /** Chave do histórico de um ambiente. */
    deploysKey: (environmentId: string | null) => readonly unknown[]
    getDeploy: (deployId: string) => Promise<EnvironmentDeployInfoDto | PortalDeployInfoDto>
    listDeploys: (environmentId: string) => Promise<(EnvironmentDeploySummaryDto | PortalDeploySummaryDto)[]>
    /** Caminho do log do deploy (NDJSON e `?snapshot=1`), com o `/api`. */
    eventsPath: (deployId: string) => string
    /** Últimas linhas dos logs do ambiente. */
    readLogs: (environmentId: string) => Promise<string>
}

const ownerBase = "/environments"

/** Rotas e chaves do dono (`/ambientes`). */
export const OWNER_DEPLOYS_API: EnvironmentDeploysApi = {
    deployKey: (deployId) => [ENVIRONMENTS_QUERY_KEY, "deploy", deployId] as const,
    deploysKey: (environmentId) => [ENVIRONMENTS_QUERY_KEY, "deploys", environmentId] as const,
    getDeploy: async (deployId) => unwrapApi((await api.get<ApiResponse<EnvironmentDeployInfoDto>>(`${ownerBase}/deploys/${encodeURIComponent(deployId)}`)).data),
    listDeploys: async (environmentId) => unwrapApi((await api.get<ApiResponse<EnvironmentDeploySummaryDto[]>>(`${ownerBase}/${environmentId}/deploys`)).data),
    eventsPath: (deployId) => `/api/environments/deploys/${encodeURIComponent(deployId)}/events`,
    readLogs: async (environmentId) => unwrapApi((await api.post<ApiResponse<{ output: string | null }>>(`${ownerBase}/${environmentId}/actions`, { action: "logs" })).data).output ?? "",
}

const DeploysApiContext = createContext<EnvironmentDeploysApi>(OWNER_DEPLOYS_API)

export function EnvironmentDeploysApiProvider({ value, children }: { value: EnvironmentDeploysApi; children: ReactNode }) {
    return <DeploysApiContext.Provider value={value}>{children}</DeploysApiContext.Provider>
}

export const useEnvironmentDeploysApi = () => useContext(DeploysApiContext)
