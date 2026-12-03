import { isValidObjectId } from "mongoose"
import type { EnvironmentDeployInfoDto, EnvironmentDeployProgressDto, EnvironmentDeploySummaryDto } from "../types"
import { loadDeployEstimate } from "./estimate"
import { Environment, EnvironmentDeploy, environmentsDb, type IEnvironment, type IEnvironmentDeploy } from "./models"
import { deploySummary } from "./service"
import { envLog } from "./settings"

/** Nome mostrado quando o ambiente do deploy foi apagado (os deploys ficam 90 dias). */
export const REMOVED_ENVIRONMENT_NAME = "Ambiente removido"

export type DeployPageData = EnvironmentDeployInfoDto

/**
 * Estado do deploy recém-iniciado, devolvido junto do id pela ação (OPE-247):
 * - `progress`: em andamento, com o mesmo início e a mesma estimativa do `meta` do stream (a barra do modal);
 * - `finished`: já encerrado (ex.: falhou na hora), com o resumo final — o card mostra o resultado, nunca "Implantando";
 * - os dois `null`: não deu para ler (o card cai no início pelo relógio do servidor, sem estimativa).
 */
export interface StartedDeployState {
    progress: EnvironmentDeployProgressDto | null
    finished: EnvironmentDeploySummaryDto | null
}

export async function loadStartedDeploy(deployId: string): Promise<StartedDeployState> {
    const unknown: StartedDeployState = { progress: null, finished: null }
    if (!isValidObjectId(deployId)) return unknown
    try {
        await environmentsDb()
        const deploy = await EnvironmentDeploy.findById(deployId).select({ log: 0 }).lean<IEnvironmentDeploy>()
        if (!deploy) return unknown
        if (deploy.status !== "running") return { progress: null, finished: deploySummary(deploy) }
        const estimate = await loadDeployEstimate(deploy)
        return { progress: { deployId, startedAt: new Date(deploy.startedAt).toISOString(), estimateMs: estimate.estimateMs, sampleSize: estimate.sampleSize, initial: estimate.initial }, finished: null }
    } catch (error) {
        envLog.warn({ deployId, err: error instanceof Error ? error.message : String(error) }, "[environments] Falha ao ler o deploy iniciado")
        return unknown
    }
}

/**
 * Cabeçalho do modal do deploy (OPE-247, `GET /api/environments/deploys/[deployId]`): o resumo do deploy (sem o
 * log, que chega pelo stream) e o nome do ambiente. `null` quando o id é inválido ou o deploy não existe (404).
 */
export async function loadDeployPage(deployId: string): Promise<DeployPageData | null> {
    if (!isValidObjectId(deployId)) return null
    await environmentsDb()
    const deploy = await EnvironmentDeploy.findById(deployId).select({ log: 0 }).lean<IEnvironmentDeploy>()
    if (!deploy) return null
    const environment = isValidObjectId(deploy.environmentId) ? await Environment.findById(deploy.environmentId).select({ name: 1 }).lean<Pick<IEnvironment, "name">>() : null
    return { deploy: deploySummary(deploy), environmentId: deploy.environmentId, environmentName: environment?.name ?? REMOVED_ENVIRONMENT_NAME }
}
