import { isValidObjectId, Types } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { AcaoAuditoria, recordAudit } from "@/lib/db"
import { decryptSecret, encryptSecret } from "@/lib/crypto/secretBox"
import { AgenticWorkbench } from "@/lib/db/models/Agentic"
import { quote } from "@/features/local-docker/commands"
import { LocalDockerPreview } from "@/features/local-docker/server/models"
import { containerVersionsCommand, envDir, gitDirsCommand, parseContainerVersions, parseGitDirs, parseSnapshot, parseSnapshotHost, snapshotCommand, snapshotFailure, type ComposeContainer, type ComposePlan } from "../commands"
import { ENVIRONMENTS_AUDIT_ENTITY, MANAGED_COMPOSE_FILE, OPEX_SERVER_NAME, REGISTRY_CONTAINER, SERVER_SNAPSHOT_TIMEOUT_MS } from "../constants"
import { withReach } from "../container-ports"
import { composeBytes, composeContentProblem } from "../managed-compose"
import { DEFAULT_CODE_DELIVERY, MACHINES, placementProblem, type AdoptInput, type EnvironmentInput, type EnvironmentsSettings, type Machine } from "../schemas"
import { environmentLimitsOf, environmentLimitsText } from "../resource-limits"
import { memoryUsedBytes, parsePercent, type ContainerUsageDto } from "../resource-usage"
import { diskUsageFor } from "./disk-usage"
import { loadDeployEstimate } from "./estimate"
import { composeOverridesText } from "../service-overrides"
import type { EnvironmentDeployDto, EnvironmentDeployProgressDto, EnvironmentDeploySummaryDto, EnvironmentDto, EnvironmentEnvValuesDto, EnvironmentListServerDto, EnvironmentsListDto, HostCapacityDto, ServiceStatusDto, UnmanagedProjectDto } from "../types"
import { deployLogSoFar } from "./hub"
import { Environment, EnvironmentComposeVersion, EnvironmentDeploy, EnvironmentServer, environmentsDb, type IEnvironment, type IEnvironmentDeploy, type IEnvironmentServer } from "./models"
import { pendingIdOf } from "./unclaimed-volumes"
import { projectRepoOf, projectsByRepo, resolveProjectLink, storedProjectOf } from "./project-link"
import { envLog, publishEnvironment, runEnvHost, type MachineAccess } from "./settings"
import { assertEnvServerReady, envServerAccessOf, envServerOfDoc, OPEX_KEY, resolveEnvServer, serverDocStatus, toRunners, type EnvServerAccess, type ServerRunners } from "./access"
import type { HostRunner } from "@/features/local-docker/server/shell"

/** Pasta e arquivos do compose de um ambiente (puro). */
export function composePlanOf(env: Pick<IEnvironment, "slug" | "source">, settings: EnvironmentsSettings): ComposePlan {
    const source = env.source
    if (source.kind === "central") return { projectName: source.projectName, dir: envDir(settings, env.slug), filesOn: "server", composeFiles: [source.composeFile], services: source.services }
    if (source.kind === "managed") return { projectName: source.projectName, dir: envDir(settings, env.slug), filesOn: "server", composeFiles: [MANAGED_COMPOSE_FILE], services: source.services }
    return { projectName: source.projectName, dir: quote(source.workingDir), filesOn: source.machine, composeFiles: source.configFiles, services: [] }
}

export function deploySummary(deploy: IEnvironmentDeploy): EnvironmentDeploySummaryDto {
    return {
        id: String(deploy._id),
        kind: deploy.kind,
        status: deploy.status,
        ref: deploy.ref,
        commit: deploy.commit,
        buildOn: deploy.buildOn,
        runOn: deploy.runOn,
        error: deploy.error,
        startedAt: new Date(deploy.startedAt).toISOString(),
        finishedAt: deploy.finishedAt ? new Date(deploy.finishedAt).toISOString() : null,
        durationMs: deploy.finishedAt ? Math.max(0, new Date(deploy.finishedAt).getTime() - new Date(deploy.startedAt).getTime()) : null,
        version: deploy.version ?? null,
        skipBuild: Boolean(deploy.skipBuild),
        resumed: Boolean(deploy.resumed),
        composeVersion: deploy.composeVersion ?? null,
        serverId: deploy.serverId ?? null,
        fromServerId: deploy.fromServerId ?? null,
        originCleanup: deploy.originCleanup ?? null,
        unclaimedVolumes:
            deploy.status === "failed" && deploy.unclaimedVolumes?.volumes.length
                ? { id: pendingIdOf(String(deploy._id), deploy.unclaimedVolumes), serverId: deploy.unclaimedVolumes.serverId ?? null, serverName: deploy.unclaimedVolumes.serverName ?? "o servidor de destino", volumes: deploy.unclaimedVolumes.volumes.map((volume) => volume.name) }
                : null,
    }
}

/** Servidor do ambiente já resolvido (a lista e o portal); sem ele, o Servidor do Opex. */
export interface EnvironmentServerFields {
    serverId: string | null
    serverName: string
    serverChangePending: boolean
    /** Servidor onde está implantado (resolvido). */
    deployedServerId: string | null
    /** Servidor que o próximo deploy retira (resolvido). */
    originServerId?: string | null
    /** Origem pendente de um mover que falhou (resolvido). */
    pendingOriginServerId?: string | null
}

export function toEnvironmentDto(env: IEnvironment, lastDeploy: IEnvironmentDeploy | null, services: ServiceStatusDto[], server: EnvironmentServerFields = { serverId: env.serverId ?? null, serverName: OPEX_SERVER_NAME, serverChangePending: false, deployedServerId: env.deployedOn?.serverId ?? null }): EnvironmentDto {
    return {
        id: String(env._id),
        name: env.name,
        slug: env.slug,
        source: env.source,
        projectId: storedProjectOf(env),
        envKeys: env.env.map((item) => item.key),
        ports: env.ports,
        healthUrl: env.healthUrl,
        buildOn: env.buildOn,
        runOn: env.runOn,
        limits: environmentLimitsOf(env.limits),
        limitsConfigured: Boolean(env.limits),
        deployedLimits: env.deployedLimits ?? null,
        composeOverrides: env.composeOverrides ?? null,
        deployedComposeOverrides: env.deployedComposeOverrides ?? null,
        deployedOn: env.deployedOn ? { buildOn: env.deployedOn.buildOn, runOn: env.deployedOn.runOn, serverId: server.deployedServerId } : null,
        serverId: server.serverId,
        serverName: server.serverName,
        serverChangePending: server.serverChangePending,
        originServerId: server.originServerId ?? null,
        pendingOriginServerId: server.pendingOriginServerId ?? null,
        codeDelivery: env.codeDelivery ?? DEFAULT_CODE_DELIVERY,
        deployedVersion: env.deployedVersion ?? null,
        deployedComposeVersion: env.deployedComposeVersion ?? null,
        lastDeploy: lastDeploy ? deploySummary(lastDeploy) : null,
        services,
        createdAt: new Date(env.createdAt).toISOString(),
        updatedAt: new Date(env.updatedAt).toISOString(),
    }
}

type DiskRead = ReturnType<typeof diskUsageFor>

/** Uso em números do container (OPE-211): CPU e RAM do `docker stats`, swap do cgroup e o disco da última leitura. */
export function usageOf(item: ComposeContainer, disk: DiskRead): ContainerUsageDto {
    const running = item.state === "running"
    const read = disk?.values.get(item.name) ?? null
    return {
        cpuPercent: running ? parsePercent(item.cpu) : null,
        memoryBytes: running ? memoryUsedBytes(item.memory) : null,
        swapBytes: running ? (item.swapBytes ?? null) : null,
        diskBytes: read?.bytes ?? null,
        volumes: read?.volumes ?? [],
        diskCheckedAt: disk?.checkedAt ?? null,
    }
}

const toService = (item: ComposeContainer, reach: { runOn: Machine; forwarded: readonly number[] }, disk: DiskRead): ServiceStatusDto => ({ service: item.service, container: item.name, state: item.state, status: item.status, ports: item.ports, listen: withReach(item.listen ?? [], reach), cpu: item.cpu, memory: item.memory, version: versionCache().get(item.id) ?? null, limits: item.limits, usage: usageOf(item, disk) })

/** Versão do `package.json` por id de container (por processo): o id muda quando o compose recria o container. */
const VERSIONS_KEY = Symbol.for("opex.environments.container-versions")
const versionStore = globalThis as unknown as Record<symbol, Map<string, string | null> | undefined>
const versionCache = () => (versionStore[VERSIONS_KEY] ??= new Map())
const VERSION_CACHE_MAX = 500

/** Lê (uma vez por container) a versão dos containers no ar que ainda não estão no cache. */
export async function loadContainerVersions(machine: Machine, context: string, containers: ComposeContainer[], run: HostRunner): Promise<void> {
    const cache = versionCache()
    const ids = [...new Set(containers.filter((item) => item.state === "running" && item.id && !cache.has(item.id)).map((item) => item.id))]
    if (!ids.length) return
    const result = await run(containerVersionsCommand(machine, context, ids), 30_000, { retryOnLost: true, quiet: true }).catch(() => null)
    if (result?.exitCode !== 0) return
    if (cache.size > VERSION_CACHE_MAX) cache.clear()
    const found = parseContainerVersions(result.output)
    for (const id of ids) if (found.has(id)) cache.set(id, found.get(id) ?? null)
}

export async function loadEnvironment(id: string): Promise<IEnvironment> {
    if (!isValidObjectId(id)) throw new DomainError(404, "Ambiente não encontrado", "ENVIRONMENT_NOT_FOUND")
    await environmentsDb()
    const env = await Environment.findById(id).lean<IEnvironment>()
    if (!env) throw new DomainError(404, "Ambiente não encontrado", "ENVIRONMENT_NOT_FOUND")
    return env
}

/** Variáveis extras decifradas (só no servidor, para gravar o `.env.opex`). */
export function envVarsOf(env: Pick<IEnvironment, "env">): { key: string; value: string }[] {
    return env.env.map((item) => ({ key: item.key, value: decryptSecret(item.value) }))
}

/** Grupos da descoberta que não são ambientes: prévias das mesas e do PC (puro). */
export function groupUnmanaged(machine: Machine, containers: ComposeContainer[], excluded: ReadonlySet<string>, gitDirs: ReadonlyMap<string, string | null>): UnmanagedProjectDto[] {
    const groups = new Map<string, ComposeContainer[]>()
    for (const item of containers) {
        if (excluded.has(item.project) || item.name === REGISTRY_CONTAINER) continue
        groups.set(item.project, [...(groups.get(item.project) ?? []), item])
    }
    return [...groups.entries()]
        .map(([projectName, items]) => {
            const first = items.find((item) => item.workingDir) ?? items[0]!
            return {
                machine,
                serverId: null as string | null,
                projectName,
                workingDir: first.workingDir || null,
                configFiles: first.configFiles,
                git: Boolean(first.workingDir && gitDirs.has(first.workingDir)),
                gitRepo: (first.workingDir && gitDirs.get(first.workingDir)) || null,
                suggestedProjectId: null as string | null,
                containers: items.length,
                running: items.filter((item) => item.state === "running").length,
                services: [...new Set(items.map((item) => item.service).filter(Boolean))].sort(),
                ports: [...new Set(items.flatMap((item) => (item.listen ?? []).flatMap((port) => (port.published ? [port.container, port.published] : [port.container]))))].sort((a, b) => a - b),
            }
        })
        .sort((a, b) => a.projectName.localeCompare(b.projectName))
}

interface MachineSnapshot {
    containers: ComposeContainer[]
    host: HostCapacityDto | null
}

const EMPTY_SNAPSHOT: MachineSnapshot = { containers: [], host: null }

async function snapshot(machine: Machine, context: string, run: HostRunner, options: { strict?: string } = {}): Promise<MachineSnapshot> {
    const result = await run(snapshotCommand(machine, context), 30_000, { retryOnLost: true })
    // Servidor remoto (OPE-242): o SSH responde mas o Docker não leu = servidor indisponível, nunca "sem containers".
    if (options.strict) {
        const failure = result.exitCode !== 0 ? result.output.trim().split("\n").pop() || `código ${result.exitCode}` : snapshotFailure(result.output)
        if (failure) throw new Error(`O Docker de ${options.strict} não respondeu: ${failure}`)
    }
    return result.exitCode === 0 ? { containers: parseSnapshot(result.output), host: parseSnapshotHost(result.output) } : EMPTY_SNAPSHOT
}

/** Projetos do compose que pertencem às prévias das mesas (ficam de fora da descoberta). */
async function previewProjects(): Promise<Set<string>> {
    const [workbenches, pc] = await Promise.all([AgenticWorkbench.find({ composeProject: { $ne: null } }).select({ composeProject: 1 }).lean(), LocalDockerPreview.find().select({ composeProject: 1 }).lean()])
    return new Set([...workbenches.map((item) => item.composeProject).filter((name): name is string => Boolean(name)), ...pc.map((item) => item.composeProject)])
}

/** Um servidor na leitura da lista (OPE-242): o acesso, o estado mostrado e o Docker de cada máquina. */
export interface ServerView {
    server: EnvServerAccess
    status: EnvironmentListServerDto
    snap: Record<Machine, MachineSnapshot>
}

/** Prazo da leitura de um servidor: um lento ou fora do ar não segura a lista (vira indisponível com o motivo). */
async function withDeadline<T>(work: Promise<T>, ms: number, name: string): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | null = null
    const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${name} não respondeu em ${Math.round(ms / 1000)} s`)), ms)
        timer.unref?.()
    })
    try {
        return await Promise.race([work, deadline])
    } finally {
        if (timer) clearTimeout(timer)
    }
}

/** Chave do servidor de um id gravado (`opex` para ausente ou o id do Servidor do Opex). */
const keyOfServer = (id: string | null | undefined, opexId: string | null) => (!id || id === opexId ? OPEX_KEY : id)
/**
 * O servidor que o próximo deploy precisa retirar (OPE-242): a origem pendente de um mover que falhou antes de derrubá-la
 * (se não for o servidor salvo) ou onde está implantado (se difere do salvo). `null` = nenhuma troca pendente.
 */
export function originKeyOf(env: Pick<IEnvironment, "deployedOn" | "serverId" | "pendingOrigin">, opexId: string | null): string | null {
    const saved = keyOfServer(env.serverId, opexId)
    const pending = env.pendingOrigin ? keyOfServer(env.pendingOrigin.serverId, opexId) : null
    if (pending && pending !== saved) return pending
    const deployed = env.deployedOn ? keyOfServer(env.deployedOn.serverId ?? null, opexId) : null
    return deployed && deployed !== saved ? deployed : null
}

/** Onde o ambiente está (implantado) ou vai estar (nunca implantado). */
const locatedKey = (env: Pick<IEnvironment, "deployedOn" | "serverId">, opexId: string | null) => keyOfServer(env.deployedOn ? (env.deployedOn.serverId ?? null) : (env.serverId ?? null), opexId)

/**
 * Lê os servidores (OPE-242): o do Opex pelo caminho de sempre e os remotos com o executor de cada um, em paralelo e com
 * prazo. `need` diz quais remotos ler (a lista lê todos os prontos para a descoberta; o portal, só os dos ambientes dele).
 */
async function readServers(envs: IEnvironment[], runners: ServerRunners, options: { all: boolean }): Promise<{ views: Map<string, ServerView>; opexId: string | null }> {
    await environmentsDb()
    const [opexDoc, remoteDocs] = await Promise.all([EnvironmentServer.findOne({ kind: "opex" }).lean<IEnvironmentServer>(), EnvironmentServer.find({ kind: { $ne: "opex" } }).lean<IEnvironmentServer[]>()])
    const opex = await envServerAccessOf(opexDoc ? envServerOfDoc(opexDoc) : { key: OPEX_KEY, id: null, remote: false, name: OPEX_SERVER_NAME, doc: null }, runners)
    const opexId = opexDoc ? String(opexDoc._id) : (opex.access.serverId ?? null)
    const located = new Set(envs.map((env) => locatedKey(env, opexId)))
    const uses = (key: string, machine: Machine) => envs.some((env) => locatedKey(env, opexId) === key && (env.deployedOn?.runOn ?? env.runOn) === machine)
    // Servidor do Opex: como antes (o PC passa por ele).
    const opexStatusBase = opexDoc ? serverDocStatus(opexDoc) : null
    const opexSettings = opex.settings
    const [server, pc] = await Promise.all([
        opex.access.serverAvailable && (options.all || uses(OPEX_KEY, "server")) ? snapshot("server", opex.access.targets.server.context, opex.run) : Promise.resolve(EMPTY_SNAPSHOT),
        opex.access.pcAvailable && (options.all || uses(OPEX_KEY, "pc")) ? snapshot("pc", opex.access.targets.pc.context, opex.run) : Promise.resolve(EMPTY_SNAPSHOT),
    ])
    const views = new Map<string, ServerView>()
    views.set(OPEX_KEY, {
        server: opex,
        snap: { server, pc },
        status: {
            id: opexId ?? OPEX_KEY,
            name: opex.name,
            isDefault: true,
            available: opex.access.serverAvailable,
            reason: opex.access.serverReason,
            readiness: opexStatusBase?.readiness ?? (opex.access.serverAvailable ? "ready" : "incomplete"),
            address: opexStatusBase?.address ?? null,
            host: server.host,
            linkHost: opexSettings.portLinkHost || null,
            lastTestOk: opexStatusBase?.lastTestOk ?? null,
        },
    })
    const remotes = remoteDocs.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"))
    await Promise.all(
        remotes.map(async (doc) => {
            const status = serverDocStatus(doc)
            const access = await envServerAccessOf(envServerOfDoc(doc), runners)
            const view: ServerView = { server: access, snap: { server: EMPTY_SNAPSHOT, pc: EMPTY_SNAPSHOT }, status: { id: status.id, name: status.name, isDefault: false, available: status.available, reason: status.reason, readiness: status.readiness, address: status.address, host: null, linkHost: status.linkHost, lastTestOk: status.lastTestOk } }
            views.set(access.key, view)
            if (!status.available || (!options.all && !located.has(access.key))) return
            try {
                const snap = await withDeadline(snapshot("server", "", access.run, { strict: doc.name }), SERVER_SNAPSHOT_TIMEOUT_MS, doc.name)
                view.snap.server = snap
                view.status.host = snap.host
            } catch (error) {
                // Inalcançável: os ambientes dele aparecem sem containers e as ações ficam paradas com o motivo.
                view.status.available = false
                view.status.reason = error instanceof Error ? error.message : String(error)
                view.server = { ...access, access: { ...access.access, serverAvailable: false, serverReason: view.status.reason } }
            }
        }),
    )
    return { views, opexId }
}

/**
 * Estado dos ambientes informados (snapshot dos Dockers onde eles rodam, versões e último deploy). Usado
 * pela lista do dono e pelo portal do cliente (que passa só os ambientes vinculados ao cliente).
 */
export async function environmentItems(
    envs: IEnvironment[],
    run: HostRunner | ServerRunners = runEnvHost,
): Promise<{ items: EnvironmentDto[]; byMachine: Record<Machine, ComposeContainer[]>; access: MachineAccess; servers: Map<string, ServerView>; serverOf: (env: Pick<IEnvironment, "deployedOn" | "serverId">) => ServerView | null }> {
    const runners = toRunners(run)
    const { views, opexId } = await readServers(envs, runners, { all: false })
    const { items } = await itemsOf(envs, views, opexId, runners)
    const opex = views.get(OPEX_KEY)!
    return { items, byMachine: { server: opex.snap.server.containers, pc: opex.snap.pc.containers }, access: opex.server.access, servers: views, serverOf: (env) => views.get(locatedKey(env, opexId)) ?? null }
}

async function itemsOf(envs: IEnvironment[], views: Map<string, ServerView>, opexId: string | null, runners: ServerRunners): Promise<{ items: EnvironmentDto[] }> {
    const deployIds = envs.map((env) => env.lastDeployId).filter((id): id is string => Boolean(id && isValidObjectId(id)))
    const deploys = new Map((await EnvironmentDeploy.find({ _id: { $in: deployIds } }).select({ log: 0 }).lean<IEnvironmentDeploy[]>()).map((item) => [String(item._id), item]))
    const projects = new Set(envs.map(composeProjectOf))
    await Promise.all(
        [...views.values()].flatMap((view) => (MACHINES as readonly Machine[]).map((machine) => loadContainerVersions(machine, view.server.access.targets[machine].context, view.snap[machine].containers.filter((item) => projects.has(item.project)), view.server.run))),
    )
    // Deploy cujo processo morreu (ex.: o redeploy do próprio app): retomado em segundo plano (só com o servidor pronto).
    if (views.get(OPEX_KEY)?.server.access.serverAvailable) void import("./resume").then(({ scheduleDeployResume }) => scheduleDeployResume(runners)).catch((error: unknown) => envLog.warn({ err: error }, "[environments] Falha ao retomar deploys interrompidos"))
    // Disco dos containers: a última leitura (no máximo a cada 5 min, em segundo plano; nunca espera aqui).
    const disks = new Map<string, Record<Machine, DiskRead>>()
    for (const [key, view] of views) {
        const read = (machine: Machine) => (view.snap[machine].containers.some((item) => projects.has(item.project)) ? diskUsageFor(machine, view.server.access.targets[machine].context, view.server.run, Date.now(), key === OPEX_KEY ? machine : `server:${key}:${machine}`) : null)
        disks.set(key, { server: read("server"), pc: read("pc") })
    }
    const items = envs.map((env) => {
        const key = locatedKey(env, opexId)
        const view = views.get(key) ?? null
        const on = env.deployedOn?.runOn ?? env.runOn
        const services = view ? view.snap[on].containers.filter((item) => item.project === composeProjectOf(env)).map((item) => toService(item, { runOn: on, forwarded: env.ports }, disks.get(key)?.[on] ?? null)) : []
        const saved = views.get(keyOfServer(env.serverId, opexId)) ?? null
        // A troca pendente: o salvo difere de onde está, ou um mover que falhou deixou a origem no ar (`pendingOrigin`).
        const originKey = originKeyOf(env, opexId)
        const serverChangePending = Boolean(originKey)
        const idOfKey = (value: string) => views.get(value)?.status.id ?? (value === OPEX_KEY ? opexId : value)
        return toEnvironmentDto(env, (env.lastDeployId && deploys.get(env.lastDeployId)) || null, services, {
            serverId: saved?.status.id ?? env.serverId ?? null,
            serverName: saved?.status.name ?? "Servidor removido",
            serverChangePending,
            originServerId: originKey ? idOfKey(originKey) : null,
            pendingOriginServerId: env.pendingOrigin ? idOfKey(keyOfServer(env.pendingOrigin.serverId, opexId)) : null,
            deployedServerId: env.deployedOn ? (views.get(keyOfServer(env.deployedOn.serverId ?? null, opexId))?.status.id ?? env.deployedOn.serverId ?? null) : null,
        })
    })
    return { items }
}

/** Lista com o estado dos serviços (snapshot dos Dockers de cada servidor e do PC) e os projetos não gerenciados. */
export async function listEnvironments(run: HostRunner | ServerRunners = runEnvHost): Promise<EnvironmentsListDto> {
    await environmentsDb()
    const runners = toRunners(run)
    const envs = await Environment.find().sort({ name: 1 }).lean<IEnvironment[]>()
    const [{ views, opexId }, previews] = await Promise.all([readServers(envs, runners, { all: true }), previewProjects()])
    // Só o modo Clonar (servidor remoto) precisa do token: sem remotos, nem consulta.
    const githubTokenConfigured = views.size > 1 ? await withDeadline(githubTokenReady(), 5_000, "GitHub").catch(() => false) : false
    const { items } = await itemsOf(envs, views, opexId, runners)
    // Gerenciados por servidor e máquina (F4): um projeto homônimo noutro servidor não é do ambiente e aparece para adotar.
    const managedAt = new Map<string, Set<string>>()
    const mark = (key: string, machine: Machine, project: string) => managedAt.set(`${key}:${machine}`, (managedAt.get(`${key}:${machine}`) ?? new Set()).add(project))
    for (const env of envs) {
        mark(locatedKey(env, opexId), env.deployedOn?.runOn ?? env.runOn, composeProjectOf(env))
        if (env.pendingOrigin) mark(keyOfServer(env.pendingOrigin.serverId, opexId), env.pendingOrigin.runOn, composeProjectOf(env))
    }
    const unmanaged: UnmanagedProjectDto[] = []
    for (const [key, view] of views) {
        for (const machine of MACHINES) {
            // As prévias das mesas só rodam no Servidor do Opex (e no PC).
            const managed = managedAt.get(`${key}:${machine}`) ?? new Set<string>()
            const excluded = key === OPEX_KEY ? new Set([...managed, ...previews]) : managed
            const containers = view.snap[machine].containers.filter((item) => !excluded.has(item.project))
            if (!containers.length) continue
            const dirs = [...new Set(containers.map((item) => item.workingDir).filter(Boolean))]
            const git = dirs.length ? parseGitDirs((await view.server.run(gitDirsCommand(machine, dirs), 20_000, { retryOnLost: true, quiet: true }).catch(() => ({ exitCode: 1, output: "" }))).output) : new Map<string, string | null>()
            unmanaged.push(...groupUnmanaged(machine, containers, excluded, git).map((item) => ({ ...item, serverId: key === OPEX_KEY ? (opexId ?? null) : key })))
        }
    }
    const opex = views.get(OPEX_KEY)!
    return {
        items: await withDeployProgress(items),
        unmanaged: await withSuggestedProjects(unmanaged),
        pcAvailable: opex.server.access.pcAvailable,
        pcReason: opex.server.access.pcReason,
        hosts: { server: opex.snap.server.host, pc: opex.snap.pc.host },
        portLinkHost: opex.server.settings.portLinkHost || null,
        serverAvailable: opex.server.access.serverAvailable,
        serverReason: opex.server.access.serverReason,
        serverId: opex.server.access.serverId,
        servers: [...views.values()].map((view) => view.status),
        githubTokenConfigured,
        checkedAt: new Date().toISOString(),
    }
}

/** Há token em Integrações › GitHub (o modo Clonar precisa dele; o token nunca sai do servidor). */
async function githubTokenReady(): Promise<boolean> {
    try {
        const { getIntegrationConfig } = await import("@/lib/integrations/runtime")
        return Boolean((await getIntegrationConfig("github"))?.token)
    } catch {
        return false
    }
}

export const composeProjectOf = (env: Pick<IEnvironment, "source">) => env.source.projectName

/** Sugestão do Adotar (OPE-264): o repositório do Opex com o mesmo `owner/repo` do `origin`. Falha = sem sugestão. */
async function withSuggestedProjects(unmanaged: UnmanagedProjectDto[]): Promise<UnmanagedProjectDto[]> {
    const repos = [...new Set(unmanaged.map((item) => item.gitRepo).filter((repo): repo is string => Boolean(repo)))]
    if (!repos.length) return unmanaged
    const byRepo = await projectsByRepo(repos).catch((error: unknown) => {
        envLog.warn({ err: error }, "[environments] Não foi possível sugerir os repositórios dos projetos não gerenciados")
        return new Map<string, string>()
    })
    return unmanaged.map((item) => ({ ...item, suggestedProjectId: (item.gitRepo && byRepo.get(item.gitRepo)) || null }))
}

/**
 * Barra "Implantando" do card (OPE-247): início e a mesma estimativa do `meta` do stream (`loadDeployEstimate`), só
 * para os ambientes com o último deploy em andamento. Falha na estimativa vira `estimateMs: null` (barra indeterminada).
 */
export async function withDeployProgress(items: EnvironmentDto[]): Promise<EnvironmentDto[]> {
    return Promise.all(
        items.map(async (item): Promise<EnvironmentDto> => {
            const last = item.lastDeploy
            if (last?.status !== "running" || !isValidObjectId(last.id)) return { ...item, deployProgress: null }
            const estimate = await loadDeployEstimate({ _id: new Types.ObjectId(last.id), environmentId: item.id, kind: last.kind })
            const progress: EnvironmentDeployProgressDto = { deployId: last.id, startedAt: last.startedAt, estimateMs: estimate.estimateMs, sampleSize: estimate.sampleSize, initial: estimate.initial }
            return { ...item, deployProgress: progress }
        }),
    )
}

export async function getEnvironment(id: string, run: HostRunner = runEnvHost): Promise<EnvironmentDto> {
    const list = await listEnvironments(run)
    const item = list.items.find((env) => env.id === id)
    if (!item) throw new DomainError(404, "Ambiente não encontrado", "ENVIRONMENT_NOT_FOUND")
    return item
}

/**
 * Variáveis da edição: `keep` mantém o valor salvo; valor vazio também mantém quando `emptyKeepsSaved`
 * (padrão, ferramentas do Agente Opex, que nunca veem os valores). A tela mostra os valores e passa
 * `emptyKeepsSaved: false`: apagar o valor grava vazio.
 */
export function mergeEnvVars(input: EnvironmentInput["env"], saved: IEnvironment["env"], options: { emptyKeepsSaved?: boolean } = {}): IEnvironment["env"] {
    const emptyKeepsSaved = options.emptyKeepsSaved ?? true
    const previous = new Map(saved.map((item) => [item.key, item.value]))
    return input.map(({ key, value, keep }) => {
        if ((keep || (emptyKeepsSaved && value === "")) && previous.has(key)) return { key, value: previous.get(key)! }
        return { key, value: encryptSecret(value) }
    })
}

/**
 * Valores das variáveis para o formulário do dono (decifrados um a um: `null` = não foi possível ler
 * aquele valor, as outras continuam editáveis). Nunca vai para o portal, o Agente Opex, log ou auditoria.
 */
export async function readEnvValues(id: string): Promise<EnvironmentEnvValuesDto> {
    const env = await loadEnvironment(id)
    return {
        items: env.env.map((item) => {
            try {
                return { key: item.key, value: decryptSecret(item.value) }
            } catch (error) {
                envLog.warn({ err: error, id, key: item.key }, "[environments] Não foi possível decifrar o valor da variável")
                return { key: item.key, value: null }
            }
        }),
    }
}

async function assertUnique(input: Pick<EnvironmentInput, "slug" | "source">, ignoreId: string | null): Promise<void> {
    const others = await Environment.find(ignoreId ? { _id: { $ne: ignoreId } } : {}).select({ slug: 1, source: 1 }).lean<IEnvironment[]>()
    if (others.some((env) => env.slug === input.slug)) throw new DomainError(409, `Já existe um ambiente com o slug "${input.slug}"`, "ENVIRONMENT_SLUG_TAKEN")
    if (others.some((env) => env.source.projectName === input.source.projectName)) throw new DomainError(409, `Já existe um ambiente com o projeto do compose "${input.source.projectName}"`, "ENVIRONMENT_PROJECT_TAKEN")
}

const auditView = (env: Pick<IEnvironment, "name" | "slug" | "source" | "ports" | "healthUrl" | "buildOn" | "runOn" | "limits" | "composeOverrides"> & { env: { key: string }[] }) => ({
    nome: env.name,
    slug: env.slug,
    origem: env.source.kind,
    projeto: env.source.projectName,
    ...(env.source.kind === "managed" ? { compose: `v${env.source.composeVersion}` } : {}),
    variaveis: env.env.map((item) => item.key),
    portas: env.ports,
    saude: env.healthUrl,
    buildEm: env.buildOn,
    executarEm: env.runOn,
    limites: environmentLimitsText(environmentLimitsOf(env.limits)),
    // Do `environment` dos serviços, só as chaves (OPE-211).
    servicos: composeOverridesText(env.composeOverrides) || "sem ajustes",
})

/** Compose gerenciado válido (vazio, acima do limite ou YAML inválido: 422 com a linha). */
export function assertComposeContent(content: string): void {
    const problem = composeContentProblem(content)
    if (problem) throw new DomainError(422, problem.message, "ENVIRONMENT_COMPOSE_INVALID", problem.line ? { line: problem.line } : undefined)
}

/** Campos do ambiente gravados no banco (o `compose` da entrada vira revisão, não campo). */
function storedFields(input: EnvironmentInput): Omit<EnvironmentInput, "compose" | "projectId"> {
    // O `projectId` é gravado à parte (OPE-264): resolvido e, quando omitido na edição, fora do `$set`.
    const { compose: _compose, projectId: _projectId, ...rest } = input
    void _compose
    void _projectId
    return rest
}

/**
 * Servidor do ambiente na gravação (OPE-242): existe, aceita a combinação de máquinas (remoto = tudo no servidor) e, num
 * adotado, não muda. Devolve o id a gravar (`null` = o Servidor do Opex) e o nome (auditoria).
 */
async function serverForInput(input: Pick<EnvironmentInput, "serverId" | "source" | "buildOn" | "runOn">, before: IEnvironment | null): Promise<{ serverId: string | null; name: string; changed: boolean }> {
    const requested = input.serverId !== undefined ? input.serverId : (before?.serverId ?? null)
    const server = await resolveEnvServer(requested)
    const problem = placementProblem(input.source, input.buildOn, input.runOn, { remote: server.remote })
    if (problem) throw new DomainError(422, problem, "ENVIRONMENT_INVALID_PLACEMENT")
    const previous = before ? await resolveEnvServer(before.serverId ?? null).catch(() => null) : null
    const changed = Boolean(before) && previous?.key !== server.key
    if (before?.source.kind === "adopted" && changed) throw new DomainError(422, "Projeto adotado: os arquivos estão no servidor onde ele foi adotado, então ele não troca de servidor.", "ENVIRONMENT_ADOPTED_SERVER_LOCKED")
    return { serverId: server.id, name: server.name, changed }
}

export async function createEnvironment(input: EnvironmentInput, actorId: string): Promise<IEnvironment> {
    await environmentsDb()
    // Decisão do dono (OPE-191): o ambiente gerenciado sempre nasce com o compose (v1).
    if (input.source.kind === "managed") assertComposeContent(input.compose ?? "")
    await assertUnique(input, null)
    const server = await serverForInput(input, null)
    const link = await resolveProjectLink(input.projectId, input.source, null)
    const now = new Date()
    const fields = storedFields(input)
    const source = fields.source.kind === "managed" ? { ...fields.source, composeVersion: 1, composeUpdatedAt: now.toISOString() } : fields.source
    const doc = await Environment.create({ ...fields, source, projectId: link.projectId, serverId: server.serverId, healthUrl: input.healthUrl || null, env: mergeEnvVars(input.env, []), createdAt: now, updatedAt: now })
    const env = doc.toObject() as IEnvironment
    if (source.kind === "managed") {
        try {
            await EnvironmentComposeVersion.create({ environmentId: String(env._id), version: 1, content: input.compose ?? "", authorId: actorId, note: null, createdAt: now, deployedAt: null })
        } catch (error) {
            await Environment.deleteOne({ _id: env._id })
            throw error
        }
    }
    await recordAudit({ userId: actorId, entidade: ENVIRONMENTS_AUDIT_ENTITY, entidadeId: String(env._id), acao: AcaoAuditoria.CRIAR, depois: { ...auditView(env), ...(link.repo ? { repositorio: link.repo } : {}), ...(server.serverId ? { servidor: server.name, codigo: env.codeDelivery ?? DEFAULT_CODE_DELIVERY } : {}), ...(source.kind === "managed" ? { composeBytes: composeBytes(input.compose ?? "") } : {}) } })
    envLog.info({ id: String(env._id), slug: env.slug }, "[environments] Ambiente criado")
    await publishEnvironment(String(env._id), "created")
    return env
}

export async function updateEnvironment(id: string, input: EnvironmentInput, actorId: string, options: { emptyKeepsSaved?: boolean } = {}): Promise<IEnvironment> {
    const before = await loadEnvironment(id)
    if (before.source.kind !== input.source.kind) throw new DomainError(422, "A origem do ambiente não pode ser trocada depois de criado", "ENVIRONMENT_SOURCE_LOCKED")
    if (before.slug !== input.slug && before.deployedOn) throw new DomainError(409, "Derrube o ambiente antes de trocar o slug", "ENVIRONMENT_DEPLOYED")
    if (before.source.projectName !== input.source.projectName && before.deployedOn) throw new DomainError(409, "Derrube o ambiente antes de trocar o projeto do compose", "ENVIRONMENT_DEPLOYED")
    await assertUnique(input, id)
    const server = await serverForInput(input, before)
    const previousProject = storedProjectOf(before)
    // Omitido (ferramentas do Agente Opex, bootstrap): o vínculo fica fora do `$set`, sem regravar o lido antes (uma
    // remoção concorrente não é desfeita) e sem conferir o repositório (um vínculo órfão não trava a edição).
    const link = input.projectId === undefined ? null : await resolveProjectLink(input.projectId, input.source, before)
    const changedLink = link !== null && link.projectId !== previousProject
    const previousRepo = changedLink && previousProject ? await projectRepoOf(previousProject) : null
    const fields = storedFields(input)
    // A revisão vigente é do serviço de revisões: um formulário aberto há tempo não volta a versão.
    const source = fields.source.kind === "managed" && before.source.kind === "managed" ? { ...fields.source, composeVersion: before.source.composeVersion, composeUpdatedAt: before.source.composeUpdatedAt } : fields.source
    const set = { ...fields, source, ...(link ? { projectId: link.projectId } : {}), ...(input.serverId !== undefined ? { serverId: server.serverId } : {}), healthUrl: input.healthUrl || null, env: mergeEnvVars(input.env, before.env, options), updatedAt: new Date() }
    await Environment.updateOne({ _id: id }, { $set: set })
    const serverAudit = server.changed ? { antes: { servidor: (await resolveEnvServer(before.serverId ?? null).catch(() => null))?.name ?? null }, depois: { servidor: server.name } } : null
    await recordAudit({ userId: actorId, entidade: ENVIRONMENTS_AUDIT_ENTITY, entidadeId: id, acao: AcaoAuditoria.ATUALIZAR, antes: { ...auditView(before), ...(changedLink ? { repositorio: previousRepo } : {}), ...(serverAudit?.antes ?? {}) }, depois: { ...auditView({ ...before, ...set }), ...(changedLink ? { repositorio: link.repo } : {}), ...(serverAudit?.depois ?? {}) } })
    // O cliente que perdeu o vínculo também relê a lista (o ambiente some do portal dele na hora).
    await publishEnvironment(id, "updated", { projectIds: previousProject ? [previousProject] : [] })
    return loadEnvironment(id)
}

/** Adota um projeto do compose já em execução (com ou sem git), no servidor onde ele foi descoberto (OPE-242). */
export async function adoptProject(input: AdoptInput, actorId: string, run: HostRunner | ServerRunners = runEnvHost): Promise<IEnvironment> {
    const server = await resolveEnvServer(input.serverId ?? null)
    const access = await envServerAccessOf(server, toRunners(run))
    assertEnvServerReady(access)
    const list = await listEnvironments(run)
    const serverKey = (serverId: string | null) => (!serverId || serverId === list.serverId ? OPEX_KEY : serverId)
    const project = list.unmanaged.find((item) => item.machine === input.machine && item.projectName === input.projectName && serverKey(item.serverId) === server.key)
    if (!project) throw new DomainError(404, "Projeto não encontrado entre os não gerenciados (ele ainda está em execução?)", "ENVIRONMENT_PROJECT_NOT_FOUND")
    if (!project.workingDir || !project.configFiles.length) throw new DomainError(422, "O projeto não informa a pasta nem os arquivos do compose (labels do Docker Compose ausentes)", "ENVIRONMENT_PROJECT_INCOMPLETE")
    const source = { kind: "adopted" as const, machine: project.machine, workingDir: project.workingDir, configFiles: project.configFiles, projectName: project.projectName, git: project.git, pullOnRedeploy: false }
    const env = await createEnvironment({ name: input.name, slug: input.slug, source, env: [], ports: [], healthUrl: "", buildOn: project.machine, runOn: project.machine, limits: null, composeOverrides: null, serverId: server.id, projectId: input.projectId ?? null }, actorId)
    const deployedOn = { buildOn: project.machine, runOn: project.machine, serverId: server.id }
    await Environment.updateOne({ _id: env._id }, { $set: { deployedOn } })
    return { ...env, deployedOn }
}

/** Ambiente pelo id ou pelo slug (ferramentas do Agente Opex). */
export async function resolveEnvironmentRef(ref: string): Promise<IEnvironment> {
    const value = ref.trim()
    if (isValidObjectId(value)) {
        await environmentsDb()
        const byId = await Environment.findById(value).lean<IEnvironment>()
        if (byId) return byId
    }
    await environmentsDb()
    const bySlug = await Environment.findOne({ slug: value.toLowerCase() }).lean<IEnvironment>()
    if (!bySlug) throw new DomainError(404, `Ambiente "${value}" não encontrado (use o id ou o slug de list_environments)`, "ENVIRONMENT_NOT_FOUND")
    return bySlug
}

/** Um deploy com o log: o ao vivo deste processo quando em andamento, senão o gravado. */
export async function getDeploy(deployId: string): Promise<EnvironmentDeployDto> {
    if (!isValidObjectId(deployId)) throw new DomainError(404, "Deploy não encontrado", "ENVIRONMENT_DEPLOY_NOT_FOUND")
    await environmentsDb()
    const deploy = await EnvironmentDeploy.findById(deployId).lean<IEnvironmentDeploy>()
    if (!deploy) throw new DomainError(404, "Deploy não encontrado", "ENVIRONMENT_DEPLOY_NOT_FOUND")
    const live = deploy.status === "running" ? deployLogSoFar(deployId) : null
    return { ...deploySummary(deploy), environmentId: deploy.environmentId, log: live ?? deploy.log ?? "" }
}

export async function listDeploys(environmentId: string): Promise<EnvironmentDeploySummaryDto[]> {
    await loadEnvironment(environmentId)
    const rows = await EnvironmentDeploy.find({ environmentId }).select({ log: 0 }).sort({ startedAt: -1 }).limit(30).lean<IEnvironmentDeploy[]>()
    return rows.map(deploySummary)
}
