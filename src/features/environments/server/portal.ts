import { DomainError } from "@/lib/api/route"
import { AgenticCentral } from "@/lib/db/models/Agentic"
import { OrcamentoClient } from "@/lib/db/models/Orcamento"
import { clientChannel } from "@/lib/pusher/channel-names"
import { publishToChannels } from "@/lib/pusher/channels"
import { assertClientAdmin, type ClientActor } from "@/features/auth/server/context"
import type { HostRunner } from "@/features/local-docker/server/shell"
import { CLIENTE_ENVIRONMENTS_EVENT, PORTAL_ACTION_FAILED, PORTAL_SERVER_CHANGE_PENDING, PORTAL_SERVER_UNAVAILABLE, type PortalEnvironmentAction } from "../constants"
import type { EnvironmentDto, PortalEnvironmentDto } from "../types"
import { healthOf } from "../view"
import { runEnvironmentAction } from "./deploy"
import { Environment, environmentsDb, type IEnvironment } from "./models"
import { existingProjectIds } from "./project-link"
import { environmentItems } from "./service"
import { envLog, loadEnvironmentsSettings, runEnvHost, type EnvironmentChange } from "./settings"

/**
 * Ambientes no **portal do cliente** (`/cliente/ambientes`). O cliente vê os ambientes dos repositórios dele
 * (`client.projectIds`): o de **central** pela central (`AgenticCentral.projectId`) e o **adotado** e o de **compose
 * gerenciado** pelo `projectId` gravado no ambiente (OPE-264). O vínculo é conferido em toda requisição; ambiente sem
 * vínculo fica só com o dono. A visão é reduzida (sem
 * variáveis, máquinas, caminhos, CPU/RAM, limites nem log; por serviço, só o estado e as portas que ele
 * escuta, OPE-211) e as ações são só implantar a ref salva,
 * levantar e reiniciar, pelo admin do cliente, chamando os mesmos serviços do dono.
 */

type PortalClient = Pick<ClientActor["client"], "_id" | "projectIds">

const NOT_FOUND = () => new DomainError(404, "Ambiente não encontrado", "ENVIRONMENT_NOT_FOUND")

/** Centrais dos repositórios vinculados ao cliente. */
async function clientCentralIds(client: PortalClient): Promise<string[]> {
    if (!client.projectIds?.length) return []
    const centrals = await AgenticCentral.find({ projectId: { $in: client.projectIds } }).select({ _id: 1 }).lean()
    return centrals.map((central) => String(central._id))
}

/** Ambientes do cliente (central vinculada ou adotado/gerenciado com o repositório dele), por nome. */
async function clientEnvironments(client: PortalClient): Promise<IEnvironment[]> {
    if (!client.projectIds?.length) return []
    await environmentsDb()
    const [centralIds, projectIds] = await Promise.all([clientCentralIds(client), existingProjectIds(client.projectIds)])
    // Vínculo a um repositório removido não vale (o `projectId` do ambiente fica órfão, sem dar acesso).
    const branches: Record<string, unknown>[] = []
    if (centralIds.length) branches.push({ "source.kind": "central", "source.centralId": { $in: centralIds } })
    if (projectIds.length) branches.push({ "source.kind": { $in: ["adopted", "managed"] }, projectId: { $in: projectIds } })
    if (!branches.length) return []
    const filter: Record<string, unknown> = branches.length === 1 ? branches[0]! : { $or: branches }
    return Environment.find(filter).sort({ name: 1 }).lean<IEnvironment[]>()
}

/** Visão reduzida do ambiente para o portal (puro). */
export function toPortalEnvironment(env: EnvironmentDto, portLinkHost: string | null = null, blockedReason: string | null = null, serverName: string = env.serverName, portLinks = true): PortalEnvironmentDto {
    const last = env.lastDeploy
    return {
        id: env.id,
        name: env.name,
        slug: env.slug,
        // Adotado e compose gerenciado não têm ref (OPE-264): o deploy refaz a pasta ou sobe a revisão vigente.
        ref: env.source.kind === "central" ? env.source.ref : null,
        // Só o nome do servidor (OPE-242): nunca host, usuário nem dados de conexão.
        serverName,
        health: healthOf(env),
        deployedVersion: env.deployedVersion,
        services: env.services.map((service) => ({ service: service.service, state: service.state, status: service.status, version: service.version, listen: service.listen })),
        portLinkHost,
        portLinks,
        lastDeploy: last && last.kind !== "delete" ? { status: last.status, startedAt: last.startedAt, finishedAt: last.finishedAt, durationMs: last.durationMs, version: last.version } : null,
        deploying: last?.status === "running",
        blockedReason,
    }
}

export async function listPortalEnvironments(client: PortalClient, run: HostRunner = runEnvHost): Promise<PortalEnvironmentDto[]> {
    const envs = await clientEnvironments(client)
    if (!envs.length) return []
    const [{ items, access, serverOf }, settings] = await Promise.all([environmentItems(envs, run), loadEnvironmentsSettings()])
    const byId = new Map(envs.map((env) => [String(env._id), env]))
    return items.map((item) => {
        // O servidor onde o ambiente está (OPE-242): o nome, o host dos links e se as ações valem.
        const env = byId.get(item.id)
        const view = env && serverOf ? serverOf(env) : null
        const available = view ? view.status.available : access.serverAvailable
        // O motivo vai como texto neutro (sem o nome nem o endereço do servidor): "servidor indisponível".
        const blocked = !available ? PORTAL_SERVER_UNAVAILABLE : item.serverChangePending ? PORTAL_SERVER_CHANGE_PENDING : null
        // Links (OPE-242, F7): só o endereço configurado explicitamente; o host SSH de um remoto nunca vai ao portal. Um
        // remoto sem endereço dos links fica sem link (o host da página é o do Opex, não o dele).
        const remote = Boolean(view && !view.status.isDefault)
        const configured = view ? view.server.settings.portLinkHost || null : settings.portLinkHost || null
        return toPortalEnvironment(item, configured, blocked, view?.status.name ?? item.serverName, !remote || Boolean(configured))
    })
}

/** Ambiente do cliente ou 404 (ambiente de outro cliente, sem vínculo ou inexistente: mesma resposta). */
export async function loadPortalEnvironment(client: PortalClient, id: string): Promise<IEnvironment> {
    const env = (await clientEnvironments(client)).find((item) => String(item._id) === id)
    if (!env) throw NOT_FOUND()
    return env
}

/**
 * Implantar (a ref salva do ambiente, sem trocar de máquina), levantar ou reiniciar — só o admin do
 * cliente. A auditoria fica com o usuário do portal; o deploy segue em segundo plano (evento no canal
 * do cliente).
 */
export async function runPortalEnvironmentAction(actor: ClientActor, id: string, action: PortalEnvironmentAction, run: HostRunner = runEnvHost): Promise<{ started: boolean }> {
    assertClientAdmin(actor)
    await loadPortalEnvironment(actor.client, id)
    try {
        return await portalAction(actor, id, action, run)
    } catch (error) {
        // O motivo do dono (chave, identidade do servidor) não vai para o cliente.
        if (error instanceof DomainError && error.code?.startsWith("ENV_SERVER_")) throw new DomainError(409, PORTAL_SERVER_UNAVAILABLE, "ENVIRONMENT_SERVER_UNAVAILABLE")
        // Troca de servidor salva pelo dono e não implantada: só ele decide o que fazer com os dados da origem.
        if (error instanceof DomainError && error.code === "ENVIRONMENT_ORIGIN_CHOICE_REQUIRED") throw new DomainError(409, PORTAL_SERVER_CHANGE_PENDING, "ENVIRONMENT_SERVER_CHANGE_PENDING")
        // Falha do comando no servidor (OPE-264): a mensagem do dono traz a última linha da saída (caminhos, arquivos do
        // compose); o cliente recebe um texto neutro, e o motivo fica no log do servidor.
        if (error instanceof DomainError && error.code === "ENVIRONMENT_ACTION_FAILED") {
            envLog.warn({ id, action, clientId: String(actor.client._id), status: error.status }, "[environments] Ação do portal do cliente falhou no servidor")
            throw new DomainError(502, PORTAL_ACTION_FAILED, "ENVIRONMENT_ACTION_FAILED")
        }
        throw error
    }
}

async function portalAction(actor: ClientActor, id: string, action: PortalEnvironmentAction, run: HostRunner): Promise<{ started: boolean }> {
    if (action === "deploy") {
        await runEnvironmentAction(id, { action: "deploy" }, actor.userId, run)
        envLog.info({ id, clientId: String(actor.client._id), userId: actor.userId }, "[environments] Deploy pedido pelo portal do cliente")
        return { started: true }
    }
    await runEnvironmentAction(id, { action }, actor.userId, run)
    envLog.info({ id, action, clientId: String(actor.client._id), userId: actor.userId }, "[environments] Ação pedida pelo portal do cliente")
    return { started: false }
}

/** Repositório de uma central (`null` = central inexistente ou sem repositório). */
async function projectOfCentral(centralId: string): Promise<string | null> {
    const central = await AgenticCentral.findById(centralId).select({ projectId: 1 }).lean()
    return central?.projectId ?? null
}

/** Clientes ativos com algum dos repositórios em `projectIds`. */
async function clientsOfProjects(projectIds: string[]): Promise<string[]> {
    if (!projectIds.length) return []
    const clients = await OrcamentoClient.find({ active: true, projectIds: { $in: projectIds } }).select({ _id: 1 }).lean()
    return clients.map((client) => String(client._id))
}

/** Vínculos que o registro já não tem: a central do apagado e os repositórios de antes de uma troca (OPE-264). */
export interface PortalLinkHint {
    centralId?: string | null
    projectIds?: (string | null)[]
}

/**
 * `{ id, change }` nos canais dos clientes vinculados (payload mínimo): os do repositório atual do ambiente (pela central
 * ou pelo `projectId`, OPE-264) e os dos vínculos de `hint`. Ambiente sem vínculo não avisa ninguém.
 */
export async function publishPortalEnvironment(id: string, change: EnvironmentChange, hint: PortalLinkHint = {}): Promise<void> {
    const linked = new Set((hint.projectIds ?? []).filter((item): item is string => Boolean(item)))
    const centrals = new Set(hint.centralId ? [hint.centralId] : [])
    const env = await Environment.findById(id).select({ source: 1, projectId: 1 }).lean<Pick<IEnvironment, "source" | "projectId">>()
    if (env?.source.kind === "central") centrals.add(env.source.centralId)
    else if (env?.projectId) linked.add(env.projectId)
    // Vínculos explícitos (adotado/gerenciado): só os de repositórios que ainda existem, como no acesso (`clientEnvironments`).
    const projects = new Set(await existingProjectIds([...linked]))
    for (const central of centrals) {
        const project = await projectOfCentral(central)
        if (project) projects.add(project)
    }
    const clients = await clientsOfProjects([...projects])
    if (!clients.length) return
    await publishToChannels(clients.map(clientChannel), CLIENTE_ENVIRONMENTS_EVENT, { id, change })
}

/** Ambiente do cliente por id ou slug (ferramentas do Agente Opex no portal). */
export async function resolvePortalEnvironment(client: PortalClient, ref: string): Promise<IEnvironment> {
    const value = ref.trim()
    const env = (await clientEnvironments(client)).find((item) => String(item._id) === value || item.slug === value)
    if (!env) throw new DomainError(404, `Ambiente "${value}" não encontrado entre os ambientes do cliente`, "ENVIRONMENT_NOT_FOUND")
    return env
}
