import { isValidObjectId } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { clientActorStillValid, type ClientActor } from "@/features/auth/server/context"
import type { PortalDeployInfoDto, PortalDeploySummaryDto } from "../types"
import { loadDeployPage } from "./deploy-page"
import { EnvironmentDeploy, environmentsDb, type IEnvironmentDeploy } from "./models"
import { loadPortalEnvironment, portalClientReaches, toPortalDeploySummary } from "./portal"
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

/** Quem abriu a conexão: o cliente e o usuário (para conferir o acesso dele, não só o do cliente). */
export type PortalStreamActor = Pick<ClientActor, "client" | "userId" | "preview">

/**
 * O usuário e o cliente (relidos do banco) ainda alcançam o ambiente: o usuário continua ativo e no cliente
 * (`clientActorStillValid`) e o cliente ainda tem o vínculo (consulta só desse ambiente, com projeção); erro de leitura fecha.
 */
async function stillLinked(actor: PortalStreamActor, environmentId: string): Promise<boolean> {
    try {
        if (!(await clientActorStillValid(actor))) return false
        return await portalClientReaches(String(actor.client._id), environmentId)
    } catch {
        return false
    }
}

/**
 * Log do deploy ao vivo (NDJSON) com o acesso conferido de novo durante a conexão (OPE-265): antes de entregar cada
 * trecho do stream, o usuário e o cliente são relidos do banco (sem reaproveitar uma conferência anterior); acesso
 * perdido (o usuário saiu do cliente ou foi desativado, o dono tirou o repositório do cliente, trocou o repositório do
 * ambiente ou desativou o cliente) encerra a conexão sem entregar o trecho. O `ping` do stream também passa pela
 * conferência, então a conexão com o deploy parado fecha sozinha.
 */
export async function openPortalDeployStream(actor: PortalStreamActor, deployId: string, signal: AbortSignal): Promise<Response> {
    const environmentId = await assertPortalDeploy(actor.client, deployId)
    const response = await openDeployStream(deployId, signal)
    if (!response.body) return response
    const reader = response.body.getReader()
    const clientId = String(actor.client._id)
    const body = new ReadableStream<Uint8Array>({
        async pull(controller) {
            const { done, value } = await reader.read()
            if (done) {
                controller.close()
                return
            }
            if (!(await stillLinked(actor, environmentId))) {
                envLog.info({ deployId, environmentId, clientId, userId: actor.userId }, "[environments] Log do deploy encerrado: o acesso deixou de valer")
                controller.close()
                await reader.cancel().catch(() => undefined)
                return
            }
            controller.enqueue(value)
        },
        cancel(reason) {
            return reader.cancel(reason)
        },
    })
    return new Response(body, { status: response.status, headers: response.headers })
}
