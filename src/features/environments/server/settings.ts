import { loggerFor } from "@/lib/logger"
import { publishAppEvent } from "@/lib/pusher/channels"
import { connectionProblem } from "@/features/local-docker/commands"
import { loadState as loadBuilderState, settingsOf as builderSettingsOf } from "@/features/local-docker/server/settings"
import { isTunnelOpen } from "@/features/local-docker/server/tunnel"
import type { HostRunner } from "@/features/local-docker/server/shell"
import type { DockerTarget } from "../commands"
import { ENVIRONMENTS_EVENT, ENVIRONMENTS_FEATURE } from "../constants"
import { DEFAULT_ENVIRONMENTS_SETTINGS, environmentsBuilderSchema, environmentsSettingsSchema, type EnvironmentsBuilder, type EnvironmentsSettings, type Machine } from "../schemas"
import type { EnvironmentsSettingsDto } from "../types"
import { EnvironmentServer, environmentsDb, type IEnvironmentServer, type IEnvironmentsState } from "./models"

export const envLog = loggerFor({ feature: ENVIRONMENTS_FEATURE })

/**
 * Comandos determinísticos dos ambientes no Servidor do Opex, por SSH direto (OPE-241; antes pelo shell do
 * OpenCode). O debug continua na integração Builder Machine, dona da conexão com o PC. Servidor sem
 * prontidão recusa com 409 e o motivo.
 */
export const runEnvHost: HostRunner = async (command, timeoutMs, options) => (await import("./servers")).opexServerRunner(command, timeoutMs, options)

/**
 * Executor de um deploy inteiro: com o executor padrão, prende o deploy ao destino atual do Servidor do Opex (todos os
 * passos vão a ele, mesmo que o servidor seja salvo com outro no meio) e devolve o destino para gravar no deploy. Um
 * executor próprio (testes, outras features) segue como está, sem destino.
 */
export async function deployRunner(run: HostRunner): Promise<{ run: HostRunner; destination: string | null; target?: import("./ssh-runner").SshTarget }> {
    if (run !== runEnvHost) return { run, destination: null }
    return (await import("./servers")).pinnedOpexRunner()
}

export type EnvironmentChange = "created" | "updated" | "deleted" | "deploy" | "status" | "settings" | "builder" | "compose" | "usage"

/**
 * `{ id, change }` no `private-app` (payload mínimo) e nos canais dos clientes vinculados ao repositório do ambiente
 * (portal; OPE-264: qualquer origem). `centralId`/`projectIds` somam vínculos que o registro já não tem: o apagado ou o
 * repositório de antes de uma troca.
 */
export async function publishEnvironment(id: string | null, change: EnvironmentChange, options: { centralId?: string | null; projectIds?: (string | null)[]; serverId?: string | null } = {}): Promise<void> {
    await publishAppEvent(ENVIRONMENTS_EVENT, { id, change, ...(options.serverId ? { serverId: options.serverId } : {}) })
    // Leitura do disco (OPE-265): o portal também mostra o uso, então os clientes com ambientes vinculados releem.
    if (!id && change === "usage") {
        try {
            const { publishPortalUsage } = await import("./portal")
            await publishPortalUsage()
        } catch (error) {
            envLog.warn({ err: error }, "[environments] Falha ao avisar o portal do cliente do uso")
        }
        return
    }
    if (!id || change === "settings" || change === "builder") return
    try {
        const { publishPortalEnvironment } = await import("./portal")
        await publishPortalEnvironment(id, change, { centralId: options.centralId, projectIds: options.projectIds })
    } catch (error) {
        envLog.warn({ err: error, id }, "[environments] Falha ao avisar o portal do cliente")
    }
}

/** Configuração legada de `environments_state.settings` (antes da OPE-241; só a migração a lê). */
export function settingsOf(state: Pick<IEnvironmentsState, "settings"> | null): EnvironmentsSettingsDto {
    if (!state?.settings) return { settings: DEFAULT_ENVIRONMENTS_SETTINGS, isDefault: true }
    const parsed = environmentsSettingsSchema.safeParse({ ...DEFAULT_ENVIRONMENTS_SETTINGS, ...state.settings })
    return parsed.success ? { settings: parsed.data, isDefault: false } : { settings: DEFAULT_ENVIRONMENTS_SETTINGS, isDefault: true }
}

/** Pasta base, porta do registry, tags mantidas e endereço dos links: as do Servidor do Opex (OPE-241). */
export async function loadEnvironmentsSettings(): Promise<EnvironmentsSettings> {
    const { loadOpexServerDoc, settingsOfServer } = await import("./servers")
    return settingsOfServer(await loadOpexServerDoc())
}


/** Builder do buildx do Servidor do Opex (OPE-242: no documento do servidor; `null` = não gerenciado: o padrão do host). */
export async function loadBuilderConfig(): Promise<EnvironmentsBuilder | null> {
    await environmentsDb()
    const state = await EnvironmentServer.findOne({ kind: "opex" }).select({ builder: 1 }).lean<Pick<IEnvironmentServer, "builder">>()
    if (!state?.builder) return null
    const parsed = environmentsBuilderSchema.safeParse(state.builder)
    return parsed.success ? parsed.data : null
}

export interface MachineAccess {
    targets: Record<Machine, DockerTarget>
    pcAvailable: boolean
    pcReason: string | null
    /** O Servidor do Opex está pronto para os comandos (OPE-241). Sem ele, o PC também não (os comandos passam pelo servidor). */
    serverAvailable: boolean
    serverReason: string | null
    serverId: string | null
}

/** Docker de cada máquina, se o Servidor do Opex está pronto e se o PC está alcançável (túnel do Builder Machine aberto). */
export async function machineAccess(run: HostRunner = runEnvHost): Promise<MachineAccess> {
    const builder = await loadBuilderState()
    const { settings } = builderSettingsOf(builder)
    const base = { context: settings.contextName, builder: settings.builderName }
    const serverBuilder = await loadBuilderConfig().catch((error: unknown) => {
        envLog.warn({ err: error }, "[environments] Falha ao ler o builder do servidor: o build usa o padrão do host")
        return null
    })
    const targets: Record<Machine, DockerTarget> = { server: { machine: "server", ...base, serverBuilder }, pc: { machine: "pc", ...base } }
    const { opexServerStatus } = await import("./servers")
    const status = await opexServerStatus()
    const server = { serverAvailable: status.available, serverReason: status.reason, serverId: status.id }
    if (!status.available) return { targets, pcAvailable: false, pcReason: status.reason, ...server }
    if (!builder?.publicKey) return { targets, pcAvailable: false, pcReason: "Configure o Builder Machine (Integrações › Builder Machine) para usar o PC", ...server }
    const problem = connectionProblem(settings)
    if (problem) return { targets, pcAvailable: false, pcReason: problem, ...server }
    const open = await isTunnelOpen(run).catch(() => false)
    return { targets, pcAvailable: open, pcReason: open ? null : "Túnel do Builder Machine fechado: abra-o em Integrações › Builder Machine", ...server }
}
