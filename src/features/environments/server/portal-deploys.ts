import { isValidObjectId } from "mongoose"
import { DomainError } from "@/lib/api/route"
import type { ClientActor } from "@/features/auth/server/context"
import type { PortalDeployInfoDto, PortalDeploySummaryDto } from "../types"
import { loadDeployPage } from "./deploy-page"
import { EnvironmentDeploy, environmentsDb, type IEnvironmentDeploy } from "./models"
import { loadPortalEnvironment, reloadPortalClient, toPortalDeploySummary } from "./portal"
import { listDeploys } from "./service"
import { envLog } from "./settings"
import { deploySnapshot, openDeployStream } from "./stream"

/**
 * Deploys no portal do cliente (OPE-265, decisão do dono: o modal completo, com o log ao vivo, ref @ commit e erro, e o
 * histórico): as mesmas leituras do dono, depois de conferir o vínculo do ambiente do deploy em toda requisição. Id
 * inválido, deploy inexistente, de ambiente apagado ou de outro cliente: a mesma resposta 404.
 */

type PortalClient = Pick<ClientActor["client"], "_id" | "projectIds">

const DEPLOY_NOT_FOUND = () => new DomainError(404, "Deploy não encontrado", "DEPLOY_NOT_FOUND")

/** Intervalo máximo entre as conferências do vínculo numa conexão aberta do log ao vivo (o `ping` do stream também confere). */
export const PORTAL_STREAM_RECHECK_MS = 1_000

/** Confere que o deploy é de um ambiente do cliente (404 nos demais casos); devolve o ambiente do deploy. */
export async function assertPortalDeploy(client: PortalClient, deployId: string): Promise<string> {
    if (!isValidObjectId(deployId)) throw DEPLOY_NOT_FOUND()
    await environmentsDb()
    const deploy = await EnvironmentDeploy.findById(deployId).select({ environmentId: 1 }).lean<Pick<IEnvironmentDeploy, "environmentId">>()
    if (!deploy) throw DEPLOY_NOT_FOUND()
    try {
        await loadPortalEnvironment(client, String(deploy.environmentId))
    } catch {
        throw DEPLOY_NOT_FOUND()
    }
    return String(deploy.environmentId)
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

/** O cliente (relido do banco) ainda alcança o ambiente: o repositório não saiu dele e o ambiente não trocou de vínculo. */
async function stillLinked(clientId: string, environmentId: string): Promise<boolean> {
    try {
        const fresh = await reloadPortalClient(clientId)
        if (!fresh) return false
        await loadPortalEnvironment(fresh, environmentId)
        return true
    } catch {
        return false
    }
}

/**
 * Log do deploy ao vivo (NDJSON) com o vínculo conferido de novo durante a conexão (OPE-265): antes de entregar uma
 * linha, se a última conferência passou de `PORTAL_STREAM_RECHECK_MS`, o cliente é relido do banco; vínculo perdido (o
 * dono tirou o repositório do cliente, trocou o repositório do ambiente ou desativou o cliente) encerra a conexão sem
 * entregar a linha. O `ping` do stream mantém a conferência viva com o deploy parado.
 */
export async function openPortalDeployStream(client: PortalClient, deployId: string, signal: AbortSignal, now: () => number = Date.now): Promise<Response> {
    const environmentId = await assertPortalDeploy(client, deployId)
    const response = await openDeployStream(deployId, signal)
    if (!response.body) return response
    const reader = response.body.getReader()
    const clientId = String(client._id)
    let checkedAt = now()
    const body = new ReadableStream<Uint8Array>({
        async pull(controller) {
            const { done, value } = await reader.read()
            if (done) {
                controller.close()
                return
            }
            if (now() - checkedAt >= PORTAL_STREAM_RECHECK_MS) {
                if (!(await stillLinked(clientId, environmentId))) {
                    envLog.info({ deployId, environmentId, clientId }, "[environments] Log do deploy encerrado: o cliente perdeu o vínculo")
                    controller.close()
                    await reader.cancel().catch(() => undefined)
                    return
                }
                checkedAt = now()
            }
            controller.enqueue(value)
        },
        cancel(reason) {
            return reader.cancel(reason)
        },
    })
    return new Response(body, { status: response.status, headers: response.headers })
}
