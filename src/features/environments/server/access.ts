import { isValidObjectId } from "mongoose"
import type { LeaseJob } from "@/features/agentic/server/build-lease"
import { DomainError } from "@/lib/api/route"
import type { HostRunner } from "@/features/local-docker/server/shell"
import { runExclusiveBuild } from "@/features/agentic/server/build-queue"
import { detachedAliveCommand } from "@/features/local-docker/detached-commands"
import { OPEX_SERVER_NAME, PC_REMOTE_REASON } from "../constants"
import { DEFAULT_ENVIRONMENTS_SETTINGS, environmentsBuilderSchema, environmentsSettingsSchema, type EnvironmentsBuilder, type EnvironmentsSettings, type Machine } from "../schemas"
import { serverReadiness } from "../server-view"
import type { DockerTarget } from "../commands"
import type { ServerReadiness } from "../types"
import { EnvironmentServer, environmentsDb, type IEnvironmentServer } from "./models"
import { deployRunner, loadEnvironmentsSettings, machineAccess, runEnvHost, type MachineAccess } from "./settings"

/**
 * Acesso de um ambiente ao servidor dele (OPE-242). O Servidor do Opex segue pelo caminho de sempre (`machineAccess`,
 * `runEnvHost`, `loadEnvironmentsSettings`); um servidor remoto tem o próprio executor SSH, as próprias configurações e
 * o próprio builder, e o PC fica indisponível (o PC com outros servidores chega na OPE-243).
 */

/** Executores por servidor: o padrão abre um executor SSH por servidor; um executor único (testes) atende todos. */
export interface ServerRunners {
    forServer(id: string | null): HostRunner
}

const DEFAULT_REMOTE = new WeakSet<HostRunner>()
const lazyRunners = new Map<string, HostRunner>()

function lazyServerRunner(id: string): HostRunner {
    let run = lazyRunners.get(id)
    if (!run) {
        run = async (command, timeoutMs, options) => (await import("./servers")).serverRunner(id)(command, timeoutMs, options)
        DEFAULT_REMOTE.add(run)
        lazyRunners.set(id, run)
    }
    return run
}

export function isServerRunners(value: unknown): value is ServerRunners {
    return Boolean(value) && typeof value === "object" && typeof (value as ServerRunners).forServer === "function"
}

/** Um `HostRunner` (o padrão ou o de um teste) ou um mapa de executores por servidor. */
export function toRunners(run?: HostRunner | ServerRunners): ServerRunners {
    if (isServerRunners(run)) return run
    const base = run ?? runEnvHost
    return { forServer: (id) => (id && base === runEnvHost ? lazyServerRunner(id) : base) }
}

/** O servidor de um ambiente, resolvido. `key` compara servidores (`opex` para o Servidor do Opex). */
export interface EnvServer {
    key: string
    /** Id do servidor remoto (`null` = Servidor do Opex). */
    id: string | null
    remote: boolean
    name: string
}

export interface EnvServerAccess extends EnvServer {
    access: MachineAccess
    settings: EnvironmentsSettings
    run: HostRunner
}

export const OPEX_KEY = "opex"

async function loadDoc(id: string): Promise<IEnvironmentServer> {
    if (!isValidObjectId(id)) throw new DomainError(404, "Servidor não encontrado", "ENV_SERVER_NOT_FOUND")
    await environmentsDb()
    const doc = await EnvironmentServer.findById(id).lean<IEnvironmentServer>()
    if (!doc) throw new DomainError(404, "O servidor do ambiente não existe mais: escolha outro em Editar", "ENV_SERVER_NOT_FOUND")
    return doc
}

/** Servidor pelo id gravado (ausente/`null` ou o id do Servidor do Opex = o Servidor do Opex). */
export async function resolveEnvServer(serverId: string | null | undefined): Promise<EnvServer & { doc: IEnvironmentServer | null }> {
    if (!serverId) return { key: OPEX_KEY, id: null, remote: false, name: OPEX_SERVER_NAME, doc: null }
    return envServerOfDoc(await loadDoc(serverId))
}

export function envServerOfDoc(doc: IEnvironmentServer): EnvServer & { doc: IEnvironmentServer } {
    if (doc.kind === "opex") return { key: OPEX_KEY, id: null, remote: false, name: doc.name, doc }
    return { key: String(doc._id), id: String(doc._id), remote: true, name: doc.name, doc }
}

export function settingsOfDoc(doc: Pick<IEnvironmentServer, "settings"> | null): EnvironmentsSettings {
    if (!doc?.settings) return DEFAULT_ENVIRONMENTS_SETTINGS
    const parsed = environmentsSettingsSchema.safeParse({ ...DEFAULT_ENVIRONMENTS_SETTINGS, ...doc.settings })
    return parsed.success ? parsed.data : DEFAULT_ENVIRONMENTS_SETTINGS
}

/** Prontidão e dados públicos de um servidor (sem segredos) para a lista, o deploy e as ações (puro). */
export function serverDocStatus(doc: IEnvironmentServer): { id: string; name: string; isDefault: boolean; available: boolean; reason: string | null; readiness: ServerReadiness; settings: EnvironmentsSettings; host: string | null; address: string | null; lastTestOk: boolean | null; linkHost: string | null } {
    const { readiness, reason } = serverReadiness({ host: doc.host, username: doc.username, authKind: doc.authKind, hasPassword: Boolean(doc.password), hasPrivateKey: Boolean(doc.privateKey), hostFingerprint: doc.hostFingerprint, hostKeyMismatch: doc.hostKeyMismatch })
    const settings = settingsOfDoc(doc)
    const isDefault = doc.kind === "opex"
    return {
        id: String(doc._id),
        name: doc.name,
        isDefault,
        available: readiness === "ready",
        reason,
        readiness,
        settings,
        host: doc.host,
        address: doc.host && doc.username ? `${doc.username}@${doc.host}` : (doc.host ?? null),
        lastTestOk: doc.lastTest ? doc.lastTest.ok : null,
        // D9: o endereço configurado ou, num remoto, o host SSH; no Servidor do Opex vazio = o endereço da tela.
        linkHost: settings.portLinkHost || (isDefault ? null : doc.host),
    }
}

export function builderConfigOf(doc: Pick<IEnvironmentServer, "builder"> | null): EnvironmentsBuilder | null {
    if (!doc?.builder) return null
    const parsed = environmentsBuilderSchema.safeParse(doc.builder)
    return parsed.success ? parsed.data : null
}

/** Acesso ao servidor do ambiente: executor, prontidão, Docker de cada máquina e as configurações (pasta base etc.). */
export async function envServerAccess(serverId: string | null | undefined, runners: ServerRunners): Promise<EnvServerAccess> {
    return envServerAccessOf(await resolveEnvServer(serverId), runners)
}

/** Acesso a um servidor já resolvido (a lista resolve todos de uma vez). */
export async function envServerAccessOf(server: EnvServer & { doc: IEnvironmentServer | null }, runners: ServerRunners): Promise<EnvServerAccess> {
    if (!server.remote) {
        const run = runners.forServer(null)
        const [access, settings] = await Promise.all([machineAccess(run), loadEnvironmentsSettings()])
        return { key: server.key, id: null, remote: false, name: server.name, access, settings, run }
    }
    const status = serverDocStatus(server.doc!)
    const target: DockerTarget = { machine: "server", context: "", builder: "", serverBuilder: builderConfigOf(server.doc) }
    const targets: Record<Machine, DockerTarget> = { server: target, pc: { machine: "pc", context: "", builder: "" } }
    const access: MachineAccess = { targets, pcAvailable: false, pcReason: PC_REMOTE_REASON, serverAvailable: status.available, serverReason: status.reason, serverId: server.id }
    return { key: server.key, id: server.id, remote: true, name: server.name, access, settings: status.settings, run: runners.forServer(server.id) }
}

/**
 * Executor preso ao destino atual do servidor (um deploy inteiro): no Servidor do Opex, o `deployRunner` de sempre; num
 * remoto com o executor padrão, o destino SSH dele; um executor próprio (testes) segue como está, sem destino.
 */
export async function pinServerRunner(server: Pick<EnvServerAccess, "remote" | "id" | "run">): Promise<{ run: HostRunner; destination: string | null; target?: import("./ssh-runner").SshTarget }> {
    if (!server.remote) return deployRunner(server.run)
    if (!DEFAULT_REMOTE.has(server.run)) return { run: server.run, destination: null }
    return (await import("./servers")).pinnedServerRunner(server.id!)
}

/** Fila do build do servidor (OPE-242): a global (com as mesas) no Servidor do Opex; uma própria em cada remoto. */
export async function runServerBuild<T>(server: Pick<EnvServer, "remote" | "id">, run: () => Promise<T>, job: { jobId?: string | null; host?: HostRunner } = {}): Promise<T> {
    if (!server.remote) return runExclusiveBuild(run)
    const lease = job.host && job.jobId ? await remoteBuildJob(job.host, job.jobId) : {}
    return runExclusiveBuild(run, { queue: `server:${server.id}`, ...lease })
}

/** Identidade do local dos jobs, sem guardar usuário, HOME ou credenciais na reserva. */
const JOB_LOCATION = `machine=$(cat /etc/machine-id) && uid=$(id -u) && [ -n "$machine" ] && [ -n "$HOME" ] && printf '%s\\0' "$machine" "$uid" "$HOME" | sha256sum`

export async function remoteBuildJob(run: HostRunner, jobId: string): Promise<LeaseJob> {
    // A conta (`id -un`) só vai para o diagnóstico de uma fila presa: diz com qual conta conferir o job.
    const identity = await run(`${JOB_LOCATION} && id -un`, 30_000, { quiet: true, retryOnLost: true })
    const [hash, account] = identity.exitCode === 0 ? identity.output.trim().split("\n").map((line) => line.trim()) : []
    const jobLocation = parseJobLocation(hash)
    const jobAccount = account && /^[A-Za-z0-9._-]{1,64}$/.test(account) ? account : null
    return { jobId, jobLocation, jobAccount, isJobAlive: (id) => jobAliveAt(run, id, jobLocation) }
}

const parseJobLocation = (line: string | undefined): string | null => /^([a-f0-9]{64})\s+-$/.exec(line ?? "")?.[1] ?? null

/** Identidade do local dos jobs (máquina, conta e `$HOME`, em hash) no destino do executor; `null` = não lida. */
export async function readJobLocation(run: HostRunner): Promise<string | null> {
    const identity = await run(JOB_LOCATION, 30_000, { quiet: true, retryOnLost: true })
    return identity.exitCode === 0 ? parseJobLocation(identity.output.trim().split("\n")[0]?.trim()) : null
}

/**
 * O job ainda roda? Confere no mesmo shell que o local dos jobs é o do disparo (`jobLocation`): outro destino (servidor
 * salvo com outro usuário, outro `$HOME` ou outra máquina) ou sem a identidade gravada responde "vivo" (desconhecido).
 */
export async function jobAliveAt(run: HostRunner, jobId: string, jobLocation: string | null): Promise<boolean> {
    if (!jobLocation) return true
    const probe = `location=$(${JOB_LOCATION}) && [ "\${location%% *}" = '${jobLocation}' ] && { ${detachedAliveCommand(jobId)}; }`
    const result = await run(probe, 30_000, { quiet: true, retryOnLost: true })
    return result.exitCode !== 0 || result.output.trim() !== "gone"
}

/** Mensagem do servidor sem prontidão (409), com o nome dele. */
export function assertEnvServerReady(server: Pick<EnvServerAccess, "access" | "remote" | "name">): void {
    if (server.access.serverAvailable) return
    const reason = server.access.serverReason ?? "O servidor não está pronto"
    throw new DomainError(409, server.remote ? `${server.name}: ${reason}` : reason, "ENV_SERVER_NOT_READY")
}
