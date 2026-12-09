import { isValidObjectId } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { AgenticCentral } from "@/lib/db/models/Agentic"
import { OrcamentoClient } from "@/lib/db/models/Orcamento"
import { clientChannel } from "@/lib/pusher/channel-names"
import { publishToChannels } from "@/lib/pusher/channels"
import { assertClientAdmin, type ClientActor } from "@/features/auth/server/context"
import type { HostRunner } from "@/features/local-docker/server/shell"
import { CLIENTE_ENVIRONMENTS_EVENT, PORTAL_ACTION_FAILED, PORTAL_SERVER_CHANGE_PENDING, PORTAL_SERVER_UNAVAILABLE, type PortalEnvironmentAction } from "../constants"
import type { EnvironmentDeploySummaryDto, EnvironmentDto, HostCapacityDto, PortalDeploySummaryDto, PortalEnvironmentDto } from "../types"
import { healthOf, portalLogsReason } from "../view"
import { runEnvironmentAction } from "./deploy"
import { Environment, EnvironmentDeploy, environmentsDb, type IEnvironment, type IEnvironmentDeploy } from "./models"
import { existingProjectIds } from "./project-link"
import { environmentItems, withDeployProgress } from "./service"
import { envLog, loadEnvironmentsSettings, runEnvHost, type EnvironmentChange } from "./settings"

/**
 * Ambientes no **portal do cliente** (`/cliente/ambientes`). O cliente vê os ambientes dos repositórios dele
 * (`client.projectIds`): o de **central** pela central (`AgenticCentral.projectId`) e o **adotado** e o de **compose
 * gerenciado** pelo `projectId` gravado no ambiente (OPE-264). O vínculo é conferido em toda requisição; ambiente sem
 * vínculo fica só com o dono. A visão é reduzida (sem variáveis, caminhos, dados SSH, portas liberadas nem os limites e
 * ajustes salvos); desde a OPE-265 leva o uso dos containers, o container e o deploy completo, e todos os usuários do
 * cliente leem os logs e os deploys. As ações são só implantar a ref salva, levantar, derrubar e reiniciar, pelo admin do
 * cliente, chamando os mesmos serviços do dono.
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

/** Resumo de um deploy no portal: sem os ids internos de servidor nem os volumes sem dono (puro). */
export function toPortalDeploySummary(deploy: EnvironmentDeploySummaryDto): PortalDeploySummaryDto {
    const { serverId: _serverId, fromServerId: _fromServerId, originCleanup: _originCleanup, unclaimedVolumes: _unclaimed, ...rest } = deploy
    return rest
}

export interface PortalEnvironmentOptions {
    portLinkHost?: string | null
    blockedReason?: string | null
    serverName?: string
    portLinks?: boolean
    /** Capacidade da máquina onde o ambiente roda (`null` = não lida). */
    capacity?: HostCapacityDto | null
    /** Motivo dos Logs indisponíveis (sem ele, a regra com o servidor e o PC disponíveis). */
    logsBlockedReason?: string | null
}

/** Visão do ambiente para o portal (puro). */
export function toPortalEnvironment(env: EnvironmentDto, options: PortalEnvironmentOptions = {}): PortalEnvironmentDto {
    const last = env.lastDeploy
    return {
        id: env.id,
        name: env.name,
        slug: env.slug,
        // Adotado e compose gerenciado não têm ref (OPE-264): o deploy refaz a pasta ou sobe a revisão vigente.
        ref: env.source.kind === "central" ? env.source.ref : null,
        origin: env.source.kind,
        // Só o nome do servidor (OPE-242): nunca host, usuário nem dados de conexão.
        serverName: options.serverName ?? env.serverName,
        health: healthOf(env),
        deployedVersion: env.deployedVersion,
        // Container, uso e limites aplicados (OPE-265): as barras do card com a mesma base de cálculo do dono.
        services: env.services.map((service) => ({ service: service.service, container: service.container, state: service.state, status: service.status, version: service.version, listen: service.listen, limits: service.limits, usage: service.usage })),
        usageContext: { machine: env.deployedOn?.runOn ?? env.runOn, capacity: options.capacity ?? null },
        portLinkHost: options.portLinkHost ?? null,
        portLinks: options.portLinks ?? true,
        lastDeploy: last && last.kind !== "delete" ? toPortalDeploySummary(last) : null,
        deployProgress: env.deployProgress ?? null,
        deploying: last?.status === "running",
        blockedReason: options.blockedReason ?? null,
        logsBlockedReason: options.logsBlockedReason !== undefined ? options.logsBlockedReason : portalLogsReason(env, { available: true, pcAvailable: true }),
    }
}

export async function listPortalEnvironments(client: PortalClient, run: HostRunner = runEnvHost): Promise<PortalEnvironmentDto[]> {
    const envs = await clientEnvironments(client)
    if (!envs.length) return []
    const [{ items: read, access, serverOf }, settings] = await Promise.all([environmentItems(envs, run), loadEnvironmentsSettings()])
    // Barra "Implantando" (OPE-265): o mesmo início e a mesma estimativa do dono.
    const items = await withDeployProgress(read)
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
        const on = item.deployedOn?.runOn ?? item.runOn
        // Logs (OPE-265): a regra do dono (servidor e PC prontos, implantado, sem deploy em andamento) com o texto neutro.
        const logsBlockedReason = portalLogsReason(item, { available, pcAvailable: (view?.server.access ?? access).pcAvailable })
        return toPortalEnvironment(item, { portLinkHost: configured, blockedReason: blocked, serverName: view?.status.name ?? item.serverName, portLinks: !remote || Boolean(configured), capacity: view?.snap[on].host ?? null, logsBlockedReason })
    })
}

/**
 * O cliente como está agora no banco (OPE-265): os repositórios vinculados de agora, para conferir de novo o vínculo
 * numa conexão aberta (o log ao vivo do deploy). `null` = removido ou desativado.
 */
export async function reloadPortalClient(clientId: string): Promise<PortalClient | null> {
    const doc = await OrcamentoClient.findById(clientId).select({ projectIds: 1, active: 1 }).lean<{ _id: unknown; projectIds?: string[]; active?: boolean } | null>()
    if (!doc || doc.active === false) return null
    return { _id: doc._id, projectIds: doc.projectIds ?? [] } as PortalClient
}

/**
 * O cliente (relido do banco agora) ainda alcança o ambiente, pela mesma regra de `clientEnvironments`, mas só para esse
 * id e com projeção (OPE-265): conferida antes de cada trecho do log ao vivo, sem carregar os outros ambientes do cliente.
 * Central: o repositório da central está no cliente; adotado e gerenciado: o `projectId` do ambiente está no cliente e o
 * repositório ainda existe.
 */
export async function portalClientReaches(clientId: string, environmentId: string): Promise<boolean> {
    if (!isValidObjectId(environmentId)) return false
    const client = await reloadPortalClient(clientId)
    const projectIds = new Set((client?.projectIds ?? []).map(String))
    if (!projectIds.size) return false
    await environmentsDb()
    const env = await Environment.findById(environmentId).select({ "source.kind": 1, "source.centralId": 1, projectId: 1 }).lean<Pick<IEnvironment, "source" | "projectId"> | null>()
    if (!env) return false
    if (env.source.kind === "central") {
        if (!isValidObjectId(env.source.centralId)) return false
        const central = await AgenticCentral.findById(env.source.centralId).select({ projectId: 1 }).lean<{ projectId?: string | null } | null>()
        return Boolean(central?.projectId && projectIds.has(String(central.projectId)))
    }
    if (!env.projectId || !projectIds.has(String(env.projectId))) return false
    return (await existingProjectIds([env.projectId])).length > 0
}

/** Ambiente do cliente ou 404 (ambiente de outro cliente, sem vínculo ou inexistente: mesma resposta). */
export async function loadPortalEnvironment(client: PortalClient, id: string): Promise<IEnvironment> {
    const env = (await clientEnvironments(client)).find((item) => String(item._id) === id)
    if (!env) throw NOT_FOUND()
    return env
}

/**
 * Implantar (a ref salva do ambiente, sem trocar de máquina), levantar, derrubar ou reiniciar — só o admin do
 * cliente. A auditoria fica com o usuário do portal; o deploy segue em segundo plano (evento no canal
 * do cliente).
 */
export async function runPortalEnvironmentAction(actor: ClientActor, id: string, action: PortalEnvironmentAction, run: HostRunner = runEnvHost): Promise<{ started: boolean }> {
    assertClientAdmin(actor)
    const env = await loadPortalEnvironment(actor.client, id)
    // Derrubar, levantar e reiniciar (OPE-265): o serviço do dono só vê o deploy deste processo; o estado gravado vale
    // para um deploy de outro processo ou à espera de retomada (a confirmação aberta ou o agente não passam por cima).
    if (action !== "deploy" && (await lastDeployRunning(env))) throw new DomainError(409, "Há um deploy deste ambiente em andamento", "ENVIRONMENT_BUSY")
    try {
        return await portalAction(actor, id, action, run)
    } catch (error) {
        throw portalError(error, { id, action, clientId: String(actor.client._id) })
    }
}

/**
 * Erro do serviço do dono no texto do portal: o motivo do dono (chave, identidade do servidor, túnel do PC, a última
 * linha da saída com caminhos e arquivos do compose) não vai para o cliente e fica no log do servidor.
 */
function portalError(error: unknown, context: { id: string; action: string; clientId: string }): unknown {
    if (!(error instanceof DomainError)) return error
    if (error.code?.startsWith("ENV_SERVER_") || error.code === "ENVIRONMENT_PC_UNAVAILABLE") return new DomainError(409, PORTAL_SERVER_UNAVAILABLE, "ENVIRONMENT_SERVER_UNAVAILABLE")
    // Troca de servidor salva pelo dono e não implantada: só ele decide o que fazer com os dados da origem.
    if (error.code === "ENVIRONMENT_ORIGIN_CHOICE_REQUIRED") return new DomainError(409, PORTAL_SERVER_CHANGE_PENDING, "ENVIRONMENT_SERVER_CHANGE_PENDING")
    if (error.code === "ENVIRONMENT_ACTION_FAILED") {
        envLog.warn({ ...context, status: error.status }, "[environments] Ação do portal do cliente falhou no servidor")
        return new DomainError(502, PORTAL_ACTION_FAILED, "ENVIRONMENT_ACTION_FAILED")
    }
    return error
}

/**
 * Logs do ambiente (OPE-265): qualquer usuário do cliente vinculado (decisão do dono), a mesma leitura do dono
 * (`runEnvironmentAction` com `logs`, últimas 200 linhas). Nunca implantado: 409. Deploy em andamento pelo estado gravado
 * (outro processo ou à espera de retomada; o serviço do dono só vê o deste processo): 409. Comando que falhou (código
 * diferente de zero, ex.: a pasta do ambiente sumiu ou falta o arquivo de variáveis, que o portal não cria): 502 neutro, sem
 * a saída do shell. A saída nunca vai para o log do servidor.
 */
export async function readPortalEnvironmentLogs(actor: ClientActor, id: string, run: HostRunner = runEnvHost): Promise<{ output: string }> {
    const env = await loadPortalEnvironment(actor.client, id)
    if (!env.deployedOn) throw new DomainError(409, "O ambiente ainda não foi implantado", "ENVIRONMENT_NOT_DEPLOYED")
    if (await lastDeployRunning(env)) throw new DomainError(409, "Há um deploy deste ambiente em andamento", "ENVIRONMENT_BUSY")
    const clientId = String(actor.client._id)
    let result: Awaited<ReturnType<typeof runEnvironmentAction>>
    try {
        // Sem a preparação que grava o arquivo de variáveis no host (quem lê os logs pode não ser admin).
        result = await runEnvironmentAction(id, { action: "logs" }, actor.userId, run, { readOnlyLogs: true })
    } catch (error) {
        throw portalError(error, { id, action: "logs", clientId })
    }
    if (result.exitCode !== undefined && result.exitCode !== 0) {
        envLog.warn({ id, action: "logs", clientId, exitCode: result.exitCode }, "[environments] Logs do portal do cliente falharam no servidor")
        throw new DomainError(502, PORTAL_ACTION_FAILED, "ENVIRONMENT_ACTION_FAILED")
    }
    envLog.info({ id, clientId, userId: actor.userId }, "[environments] Logs lidos pelo portal do cliente")
    return { output: result.output ?? "" }
}

/** O último deploy do ambiente está em andamento no banco (vale para qualquer processo). */
async function lastDeployRunning(env: Pick<IEnvironment, "lastDeployId">): Promise<boolean> {
    if (!env.lastDeployId || !isValidObjectId(env.lastDeployId)) return false
    const deploy = await EnvironmentDeploy.findById(env.lastDeployId).select({ status: 1 }).lean<Pick<IEnvironmentDeploy, "status"> | null>()
    return deploy?.status === "running"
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

/**
 * Leitura do disco terminou (`publishEnvironment(null, "usage")`, OPE-265): `{ id: null, change: "usage" }` nos canais
 * dos clientes ativos que têm algum ambiente vinculado (central ou `projectId` de um repositório que ainda existe).
 */
export async function publishPortalUsage(): Promise<void> {
    await environmentsDb()
    const envs = await Environment.find().select({ source: 1, projectId: 1 }).lean<Pick<IEnvironment, "source" | "projectId">[]>()
    const centralIds = [...new Set(envs.flatMap((env) => (env.source.kind === "central" ? [env.source.centralId] : [])))]
    const linked = envs.flatMap((env) => (env.source.kind !== "central" && env.projectId ? [env.projectId] : []))
    const projects = new Set(await existingProjectIds(linked))
    if (centralIds.length) {
        const centrals = await AgenticCentral.find({ _id: { $in: centralIds } }).select({ projectId: 1 }).lean<{ projectId?: string | null }[]>()
        for (const central of centrals) if (central.projectId) projects.add(central.projectId)
    }
    const clients = await clientsOfProjects([...projects])
    if (!clients.length) return
    await publishToChannels(clients.map(clientChannel), CLIENTE_ENVIRONMENTS_EVENT, { id: null, change: "usage" })
}

/** Ambiente do cliente por id ou slug (ferramentas do Agente Opex no portal). */
export async function resolvePortalEnvironment(client: PortalClient, ref: string): Promise<IEnvironment> {
    const value = ref.trim()
    const env = (await clientEnvironments(client)).find((item) => String(item._id) === value || item.slug === value)
    if (!env) throw new DomainError(404, `Ambiente "${value}" não encontrado entre os ambientes do cliente`, "ENVIRONMENT_NOT_FOUND")
    return env
}
