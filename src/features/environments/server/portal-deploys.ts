import { isValidObjectId } from "mongoose"
import { DomainError } from "@/lib/api/route"
import type { ClientActor } from "@/features/auth/server/context"
import type { PortalDeployInfoDto, PortalDeploySummaryDto } from "../types"
import { loadDeployPage } from "./deploy-page"
import { EnvironmentDeploy, environmentsDb, type IEnvironmentDeploy } from "./models"
import { loadPortalEnvironment, toPortalDeploySummary } from "./portal"
import { listDeploys } from "./service"
import { deploySnapshot, openDeployStream } from "./stream"

/**
 * Deploys no portal do cliente (OPE-265, decisão do dono: o modal completo, com o log ao vivo, ref @ commit e erro, e o
 * histórico): as mesmas leituras do dono, depois de conferir o vínculo do ambiente do deploy em toda requisição. Id
 * inválido, deploy inexistente, de ambiente apagado ou de outro cliente: a mesma resposta 404.
 */

type PortalClient = Pick<ClientActor["client"], "_id" | "projectIds">

const DEPLOY_NOT_FOUND = () => new DomainError(404, "Deploy não encontrado", "DEPLOY_NOT_FOUND")

/** Confere que o deploy é de um ambiente do cliente (404 nos demais casos). */
export async function assertPortalDeploy(client: PortalClient, deployId: string): Promise<void> {
    if (!isValidObjectId(deployId)) throw DEPLOY_NOT_FOUND()
    await environmentsDb()
    const deploy = await EnvironmentDeploy.findById(deployId).select({ environmentId: 1 }).lean<Pick<IEnvironmentDeploy, "environmentId">>()
    if (!deploy) throw DEPLOY_NOT_FOUND()
    try {
        await loadPortalEnvironment(client, String(deploy.environmentId))
    } catch {
        throw DEPLOY_NOT_FOUND()
    }
}

/** Histórico de deploys de um ambiente do cliente (os 30 últimos, sem o log). */
export async function listPortalDeploys(client: PortalClient, environmentId: string): Promise<PortalDeploySummaryDto[]> {
    await loadPortalEnvironment(client, environmentId)
    return (await listDeploys(environmentId)).map(toPortalDeploySummary)
}

/** Cabeçalho do modal do deploy no portal. */
export async function loadPortalDeploy(client: PortalClient, deployId: string): Promise<PortalDeployInfoDto> {
    await assertPortalDeploy(client, deployId)
    const data = await loadDeployPage(deployId)
    if (!data) throw DEPLOY_NOT_FOUND()
    return { deploy: toPortalDeploySummary(data.deploy), environmentId: data.environmentId, environmentName: data.environmentName }
}

/** Retrato do log do deploy (`?snapshot=1`). */
export async function portalDeploySnapshot(client: PortalClient, deployId: string) {
    await assertPortalDeploy(client, deployId)
    return deploySnapshot(deployId)
}

/** Log do deploy ao vivo (NDJSON). */
export async function openPortalDeployStream(client: PortalClient, deployId: string, signal: AbortSignal): Promise<Response> {
    await assertPortalDeploy(client, deployId)
    return openDeployStream(deployId, signal)
}
