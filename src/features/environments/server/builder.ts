import { randomUUID } from "node:crypto"
import { DomainError } from "@/lib/api/route"
import { AcaoAuditoria, recordAudit } from "@/lib/db"
import { isPreviewInstance } from "@/lib/instance"
import { isBuildActive, runExclusiveBuild } from "@/features/agentic/server/build-queue"
import { BuildQueueBlockedError, releaseStaleBuildLease, staleBuildLease } from "@/features/agentic/server/build-lease"
import { lastLine, type HostRunner } from "@/features/local-docker/server/shell"
import {
    builderContainer,
    builderDeleteCommand,
    builderEnsureCommand,
    builderRecreateCommand,
    builderStartCommand,
    builderStatusCommand,
    builderStopCommand,
    builderUpdateCommand,
    builderUseCommand,
    cpuModeOf,
    NETWORK_HOST_FLAG,
    needsRecreate,
    parseBuilderStatus,
    unknownFlags,
    type ParsedBuilderStatus,
} from "../builder-commands"
import { ENVIRONMENTS_AUDIT_ENTITY } from "../constants"
import { appliedLimits, limitsDiffer } from "../resource-limits"
import { environmentsBuilderSchema, type BuilderAction, type BuilderActionInput, type EnvironmentsBuilder } from "../schemas"
import type { BuilderLastActionDto, BuilderResultDto, BuilderStatus, EnvironmentsBuilderDto } from "../types"
import { EnvironmentServer, environmentsDb, type IEnvironmentServer } from "./models"
import { envLog, publishEnvironment, runEnvHost } from "./settings"
import { pinServerRunner, remoteBuildJob, toRunners } from "./access"
import { newJobId } from "@/features/local-docker/server/detached"

/**
 * Builder do buildx do **servidor** (linha "Builder do servidor" em Ambientes): estado, configuração e
 * ações. Limites mudam por recriação com `--keep-state` na vez da fila global do build; com um build em
 * andamento, `docker update` na hora e a recriação fica pendente até o build terminar (agendador e
 * motor da fila). Ver `aicontext/modules/environments.md`, "Builder do servidor".
 */

const ENTITY_ID = "builder"
const STATUS_TIMEOUT = 30_000
const RECREATE_TIMEOUT = 10 * 60_000
const ACTION_TIMEOUT = 5 * 60_000

const ACTION_LABELS: Record<BuilderAction, string> = { create: "criar", start: "levantar", stop: "derrubar", recreate: "recriar", delete: "apagar" }

type BuilderState = Pick<IEnvironmentServer, "builder" | "builderPending" | "builderLastAction">

/**
 * Builder por servidor (OPE-242): a configuração, a pendência e a última ação ficam no documento do servidor
 * (`serverId` = um servidor remoto; `null` = o Servidor do Opex). A fila do build é a do servidor.
 */
const filterOf = (serverId: string | null): Record<string, unknown> => (serverId ? { _id: serverId } : { kind: "opex" })
/** Fila do build do servidor: a global no Servidor do Opex (com as mesas) e uma própria em cada remoto. */
export const builderQueueOf = (serverId: string | null) => (serverId ? `server:${serverId}` : undefined)
/** Executor do servidor: o informado (Servidor do Opex ou o de um teste) ou o padrão do remoto. */
const hostFor = (run: HostRunner, serverId: string | null) => (serverId ? toRunners(run).forServer(serverId) : run)

/** Evento do builder: `{ id: null, change: "builder" }` e, num remoto, o `serverId`. */
const publishBuilder = (serverId: string | null) => (serverId ? publishEnvironment(null, "builder", { serverId }) : publishEnvironment(null, "builder"))

async function loadState(serverId: string | null): Promise<{ config: EnvironmentsBuilder | null; state: BuilderState | null }> {
    await environmentsDb()
    const state = await EnvironmentServer.findOne(filterOf(serverId)).select({ builder: 1, builderPending: 1, builderLastAction: 1 }).lean<BuilderState>()
    const parsed = state?.builder ? environmentsBuilderSchema.safeParse(state.builder) : null
    return { config: parsed?.success ? parsed.data : null, state }
}

/**
 * Toda gravação da pendência (pedido novo, Apagar, recriação feita) invalida a reivindicação de um tick em andamento
 * (OPE-242, F15): a tentativa dele não devolve mais a pendência.
 */
const setState = (serverId: string | null, set: Record<string, unknown>) => EnvironmentServer.updateOne(filterOf(serverId), { $set: "builderPending" in set ? { ...set, builderPendingClaim: null } : set })

async function lastAction(serverId: string | null, action: BuilderLastActionDto["action"], ok: boolean, message: string): Promise<void> {
    await setState(serverId, { builderLastAction: { action, ok, message, at: new Date() } })
}

async function readHost(name: string | null, run: HostRunner): Promise<{ parsed: ParsedBuilderStatus | null; error: string | null }> {
    try {
        const result = await run(builderStatusCommand(name), STATUS_TIMEOUT, { retryOnLost: true, quiet: true })
        if (result.exitCode !== 0) return { parsed: null, error: `O Docker do servidor não respondeu${lastLine(result.output) ? `: ${lastLine(result.output)}` : ""}` }
        const parsed = parseBuilderStatus(result.output)
        // Daemon fora do ar: o `inspect` falha igual a um builder removido; nunca mostrar "Não existe" nem oferecer Criar.
        if (!parsed.dockerOk) return { parsed: null, error: "O Docker do servidor não respondeu (docker info falhou): o estado do builder é desconhecido" }
        return { parsed, error: null }
    } catch (error) {
        return { parsed: null, error: error instanceof Error ? error.message : String(error) }
    }
}

function statusOf(parsed: ParsedBuilderStatus | null): BuilderStatus {
    if (!parsed) return "unknown"
    if (!parsed.exists) return "missing"
    if (parsed.driver !== "docker-container") return "unmanageable"
    return parsed.container?.state === "running" ? "running" : "stopped"
}

/** Valores de "Gerenciar": o que o host tem hoje (nome, limites, flags) ou um builder novo do Opex. */
export function suggestedConfig(parsed: ParsedBuilderStatus | null): EnvironmentsBuilder {
    if (!parsed?.name || !parsed.exists || parsed.driver !== "docker-container") return { name: "opex-builder", memoryGb: null, cpus: null, swapGb: null, useAsDefault: true, allowNetworkHost: false }
    const applied = parsed.container ? appliedLimits(parsed.container) : { memoryGb: null, swapGb: null, cpus: null }
    return { name: parsed.name, ...applied, useAsDefault: parsed.current === parsed.name, allowNetworkHost: parsed.flags.includes(NETWORK_HOST_FLAG) }
}

function toDto(config: EnvironmentsBuilder | null, state: BuilderState | null, parsed: ParsedBuilderStatus | null, error: string | null, buildRunning: boolean): EnvironmentsBuilderDto {
    const name = config?.name ?? parsed?.name ?? null
    const applied = parsed?.exists && parsed.container ? appliedLimits(parsed.container) : null
    const last = state?.builderLastAction
    return {
        config,
        name,
        managed: Boolean(config),
        status: statusOf(parsed),
        driver: parsed?.driver ?? null,
        container: name && parsed?.exists && parsed.driver === "docker-container" ? builderContainer(name) : null,
        containerMissing: Boolean(parsed?.exists && parsed.driver === "docker-container" && !parsed.container),
        isHostDefault: Boolean(name && parsed?.current === name),
        applied,
        limitsDiffer: Boolean(config && applied && limitsDiffer(config, applied)),
        flags: parsed?.flags ?? [],
        unknownFlags: unknownFlags(parsed?.flags ?? []),
        usage: statusOf(parsed) === "running" ? (parsed?.usage ?? null) : null,
        host: parsed?.host ?? null,
        suggested: config ?? suggestedConfig(parsed),
        pending: state?.builderPending ? { requestedAt: new Date(state.builderPending.requestedAt).toISOString(), reason: state.builderPending.reason } : null,
        lastAction: last ? { action: last.action as BuilderLastActionDto["action"], ok: last.ok, message: last.message, at: new Date(last.at).toISOString() } : null,
        buildRunning,
        error,
        checkedAt: new Date().toISOString(),
    }
}

const buildRunningNow = (serverId: string | null) => isBuildActive(builderQueueOf(serverId)).catch(() => false)

/** Estado da linha: configuração, o que o host tem (existe, rodando, limites, uso) e pendências. */
export async function getBuilderStatus(run: HostRunner = runEnvHost, serverId: string | null = null): Promise<EnvironmentsBuilderDto> {
    const { config, state } = await loadState(serverId)
    const [{ parsed, error }, buildRunning, stale] = await Promise.all([readHost(config?.name ?? null, hostFor(run, serverId)), buildRunningNow(serverId), staleQueueOf(serverId)])
    return { ...toDto(config, state, parsed, error, buildRunning), staleQueue: stale }
}

/** Reserva vencida da fila do build de um remoto ("Liberar a fila"); o Servidor do Opex usa a fila global das mesas. */
async function staleQueueOf(serverId: string | null): Promise<EnvironmentsBuilderDto["staleQueue"]> {
    if (!serverId) return null
    const stale = await staleBuildLease(builderQueueOf(serverId)!).catch(() => null)
    return stale ? { jobId: stale.jobId, account: stale.jobAccount, expiredAt: stale.expiredAt } : null
}

/**
 * Libera a fila do build presa a um job que o Opex não consegue conferir (OPE-242, F11): ação explícita do dono, depois
 * de conferir no servidor que o job terminou. Só tira a reserva vencida daquele job (renovada no meio = 409).
 */
export async function releaseBuildQueue(serverId: string, jobId: string, actorId: string, run: HostRunner = runEnvHost): Promise<BuilderResultDto> {
    const released = await releaseStaleBuildLease(builderQueueOf(serverId)!, jobId)
    if (!released) throw new DomainError(409, "A fila do build não está mais presa a este job (ele foi retomado, terminou ou a fila já foi liberada): atualize e confira de novo.", "BUILD_QUEUE_NOT_STALE")
    const message = `Fila do build liberada (job ${jobId}).`
    await audit(serverId, actorId, AcaoAuditoria.ATUALIZAR, { acao: "liberar a fila do build", job: jobId })
    envLog.info({ serverId, jobId }, "[environments] Fila do build do servidor liberada pelo dono")
    await publishBuilder(serverId)
    return { builder: await getBuilderStatus(run, serverId), message }
}

/** Roda um comando do builder; a falha vira erro com a última linha da saída (e fica na linha). */
async function exec(serverId: string | null, action: BuilderLastActionDto["action"], command: string, timeoutMs: number, run: HostRunner, label: string, jobId?: string): Promise<void> {
    const result = await run(command, timeoutMs, { detached: true, ...(jobId ? { jobId } : {}) })
    if (result.exitCode === 0) return
    const message = `Não foi possível ${label}${lastLine(result.output) ? `: ${lastLine(result.output)}` : ""}`
    await lastAction(serverId, action, false, message)
    envLog.warn({ action, exitCode: result.exitCode, serverId }, "[environments] Falha no builder do servidor")
    await publishBuilder(serverId)
    throw new DomainError(502, message, "BUILDER_FAILED")
}

/** Recria na vez da fila do build do servidor (nenhum build começa no meio). */
async function recreateInTurn(serverId: string | null, config: EnvironmentsBuilder, run: HostRunner, action: BuilderLastActionDto["action"]): Promise<void> {
    // Num remoto, a reserva da fila leva o job da recriação (F8): vencida, só passa adiante com ele terminado.
    const jobId = newJobId("builder-recreate")
    const host = serverId ? (await pinServerRunner({ remote: true, id: serverId, run })).run : run
    const lease = serverId ? await remoteBuildJob(host, jobId) : {}
    try {
        await runExclusiveBuild(() => exec(serverId, action, builderRecreateCommand(config), RECREATE_TIMEOUT, host, `recriar o builder ${config.name}`, jobId), { queue: builderQueueOf(serverId), ...lease })
    } catch (error) {
        // Fila presa a um job que a conta atual não confere (OPE-242, F11): 409 com o que fazer, nunca o 500 genérico.
        if (error instanceof BuildQueueBlockedError) throw new DomainError(409, error.message, BUILD_QUEUE_BLOCKED, { jobId: error.jobId, account: error.jobAccount })
        throw error
    }
}

const BUILD_QUEUE_BLOCKED = "BUILD_QUEUE_BLOCKED"
const isQueueBlocked = (error: unknown) => error instanceof DomainError && error.code === BUILD_QUEUE_BLOCKED

/** Recria agora (salvar/Recriar) e tira a pendência, que perdeu o sentido. */
async function recreateNow(serverId: string | null, config: EnvironmentsBuilder, run: HostRunner, action: BuilderLastActionDto["action"]): Promise<void> {
    await recreateInTurn(serverId, config, run, action)
    await setState(serverId, { builderPending: null })
}

/**
 * Reivindica a pendência de forma atômica: só um chamador (tick, motor da fila) a recebe. Devolve a pendência tomada e
 * o id desta tentativa (`builderPendingClaim`), sem o qual ela não pode ser devolvida.
 */
async function claimPending(serverId: string | null): Promise<{ pending: NonNullable<BuilderState["builderPending"]>; claim: string } | null> {
    const claim = randomUUID()
    const claimed = await EnvironmentServer.findOneAndUpdate({ ...filterOf(serverId), builderPending: { $ne: null } }, { $set: { builderPending: null, builderPendingClaim: claim } }).lean<BuilderState>()
    return claimed?.builderPending ? { pending: claimed.builderPending, claim } : null
}

/**
 * Devolve a pendência tomada só se ela ainda é desta tentativa: um pedido novo ou Apagar no meio invalidaram a
 * reivindicação, e a pendência cancelada não volta. `true` = devolvida.
 */
async function restorePending(serverId: string | null, taken: { pending: NonNullable<BuilderState["builderPending"]>; claim: string }): Promise<boolean> {
    const result = await EnvironmentServer.updateOne({ ...filterOf(serverId), builderPending: null, builderPendingClaim: taken.claim }, { $set: { builderPending: taken.pending, builderPendingClaim: null } })
    return result.modifiedCount > 0
}

/** A tentativa terminou (recriou ou falhou de vez): a reivindicação dela sai, se ainda for a vigente. */
async function dropClaim(serverId: string | null, claim: string): Promise<void> {
    await EnvironmentServer.updateOne({ ...filterOf(serverId), builderPendingClaim: claim }, { $set: { builderPendingClaim: null } })
}

async function markPending(serverId: string | null, reason: string): Promise<void> {
    await setState(serverId, { builderPending: { requestedAt: new Date(), reason } })
}

async function audit(serverId: string | null, userId: string, acao: (typeof AcaoAuditoria)[keyof typeof AcaoAuditoria], depois: Record<string, unknown>, antes?: Record<string, unknown>): Promise<void> {
    const servidor = serverId ? { servidor: serverId } : {}
    await recordAudit({ userId, entidade: ENVIRONMENTS_AUDIT_ENTITY, entidadeId: ENTITY_ID, acao, ...(antes ? { antes } : {}), depois: { ...depois, ...servidor } })
}

/**
 * Salva a configuração e aplica: builder inexistente só salva (a linha oferece Criar); nada mudou, nada
 * roda; com build em andamento, `docker update` agora e a recriação pendente; senão recria com `--keep-state`.
 */
export async function saveBuilderConfig(input: EnvironmentsBuilder, actorId: string, run: HostRunner = runEnvHost, serverId: string | null = null): Promise<BuilderResultDto> {
    const config = environmentsBuilderSchema.parse(input)
    const host = hostFor(run, serverId)
    const { config: before } = await loadState(serverId)
    const { parsed, error } = await readHost(config.name, host)
    if (!parsed) throw new DomainError(502, error ?? "O Docker do servidor não respondeu", "BUILDER_DOCKER_FAILED")
    if (parsed.host && config.cpus !== null && config.cpus > parsed.host.cpus) throw new DomainError(422, `O servidor tem ${parsed.host.cpus} CPUs: use até ${parsed.host.cpus}`, "BUILDER_INVALID_LIMITS")
    if (parsed.exists && parsed.driver !== "docker-container") throw new DomainError(409, `O builder "${config.name}" usa o driver ${parsed.driver ?? "desconhecido"} (sem container nem limites): escolha outro nome`, "BUILDER_UNMANAGEABLE")

    await setState(serverId, { builder: config })
    await audit(serverId, actorId, before ? AcaoAuditoria.ATUALIZAR : AcaoAuditoria.CRIAR, { acao: "configurar", ...config }, before ?? undefined)
    envLog.info({ builder: config, serverId }, "[environments] Builder do servidor configurado")

    let message: string
    if (!parsed.exists) message = `Configuração salva. O builder ${config.name} não existe: use Criar.`
    else if (!needsRecreate(config, parsed)) {
        if (config.useAsDefault && parsed.current !== config.name) await exec(serverId, "configure", builderUseCommand(config), ACTION_TIMEOUT, host, `marcar ${config.name} como builder do host`)
        message = "Configuração salva (os limites já estavam aplicados)."
    } else if (await buildRunningNow(serverId)) {
        const update = parsed.container ? builderUpdateCommand(config, cpuModeOf(parsed.container)) : null
        if (update) await exec(serverId, "configure", update, ACTION_TIMEOUT, host, `aplicar os limites em ${config.name}`)
        await markPending(serverId, "Limites alterados durante um build")
        message = update
            ? "Há um build em andamento: os limites foram aplicados na hora (docker update) e a recriação com --keep-state roda quando o build terminar."
            : "Há um build em andamento: a recriação com --keep-state roda quando o build terminar."
    } else {
        await recreateNow(serverId, config, host, "configure")
        message = `Builder ${config.name} recriado com os novos limites (cache mantido).`
    }
    await lastAction(serverId, "configure", true, message)
    await publishBuilder(serverId)
    return { builder: await getBuilderStatus(run, serverId), message }
}

/**
 * Ação no builder configurado. Derrubar/Apagar com um build em andamento exigem `force` (o build falha);
 * Apagar exige `confirm` (perde o cache); Recriar com build em andamento fica pendente.
 */
export async function runBuilderAction(input: BuilderActionInput, actorId: string, run: HostRunner = runEnvHost, serverId: string | null = null): Promise<BuilderResultDto> {
    const { config } = await loadState(serverId)
    if (!config) throw new DomainError(409, "Configure o builder do servidor (Gerenciar) antes", "BUILDER_NOT_CONFIGURED")
    const host = hostFor(run, serverId)
    const { action } = input
    if (action === "delete" && !input.confirm) throw new DomainError(409, "Apagar remove o builder e todo o cache de build: confirme para continuar", "BUILDER_CONFIRM_REQUIRED")
    const building = await buildRunningNow(serverId)
    if ((action === "stop" || action === "delete") && building && !input.force)
        throw new DomainError(409, `Há um build em andamento: ${ACTION_LABELS[action]} o builder agora faz o build em curso falhar. Confirme para continuar.`, "BUILDER_BUILD_RUNNING")
    const { parsed } = await readHost(config.name, host)
    if (parsed && !parsed.exists && (action === "start" || action === "stop" || action === "recreate")) throw new DomainError(409, `O builder ${config.name} não existe: use Criar`, "BUILDER_MISSING")

    let message: string
    if (action === "recreate" && building) {
        await markPending(serverId, "Recriar pedido durante um build")
        message = "Há um build em andamento: a recriação com --keep-state roda quando ele terminar."
    } else if (action === "recreate") {
        await recreateNow(serverId, config, host, "recreate")
        message = `Builder ${config.name} recriado (cache mantido).`
    } else {
        const command = action === "create" ? builderEnsureCommand(config) : action === "start" ? builderStartCommand(config) : action === "stop" ? builderStopCommand(config) : builderDeleteCommand(config)
        await exec(serverId, action, command, ACTION_TIMEOUT, host, `${ACTION_LABELS[action]} o builder ${config.name}`)
        if (action === "delete") await setState(serverId, { builderPending: null })
        message =
            action === "create"
                ? parsed?.exists
                    ? `O builder ${config.name} já existia: no ar.`
                    : `Builder ${config.name} criado com os limites salvos.`
                : action === "start"
                  ? `Builder ${config.name} no ar.`
                  : action === "stop"
                    ? `Builder ${config.name} derrubado (o cache continua).`
                    : `Builder ${config.name} apagado com o cache.`
    }
    await lastAction(serverId, action, true, message)
    await audit(serverId, actorId, action === "delete" ? AcaoAuditoria.EXCLUIR : action === "create" ? AcaoAuditoria.CRIAR : AcaoAuditoria.ATUALIZAR, { acao: action, nome: config.name, ...(input.force ? { forcado: true } : {}) })
    envLog.info({ action, name: config.name, serverId }, "[environments] Ação no builder do servidor")
    await publishBuilder(serverId)
    return { builder: await getBuilderStatus(run, serverId), message }
}

/** Recriação adiada de um servidor (ver `runPendingBuilderRecreate`). */
async function runPendingFor(serverId: string | null, run: HostRunner): Promise<boolean> {
    const { config, state } = await loadState(serverId)
    if (!state?.builderPending) return false
    if (!config) {
        await setState(serverId, { builderPending: null })
        return false
    }
    if (await buildRunningNow(serverId)) return false
    const claimed = await claimPending(serverId)
    if (!claimed) return false
    try {
        await recreateInTurn(serverId, config, hostFor(run, serverId), "pending")
    } catch (error) {
        if (isQueueBlocked(error)) {
            // A recriação não rodou (OPE-242, F12): a pendência volta, só se ainda for desta tentativa (F15: um pedido
            // novo ou Apagar no meio a invalidaram), e a linha diz por quê; depois de "Liberar a fila", o próximo tick a roda.
            if (await restorePending(serverId, claimed)) {
                await lastAction(serverId, "pending", false, `Recriação pendente aguardando a fila do build: ${(error as Error).message}`)
                await publishBuilder(serverId)
                envLog.warn({ serverId }, "[environments] Recriação pendente do builder aguardando a fila do build presa")
            }
            return false
        }
        await dropClaim(serverId, claimed.claim)
        // A falha fica na linha (`builderLastAction`); a pendência já foi consumida e não volta.
        envLog.warn({ err: error, serverId }, "[environments] Falha na recriação pendente do builder do servidor")
        return false
    }
    await dropClaim(serverId, claimed.claim)
    const message = `Builder ${config.name} recriado depois do build (cache mantido).`
    await lastAction(serverId, "pending", true, message)
    await audit(serverId, "system", AcaoAuditoria.ATUALIZAR, { acao: "recriar (pendente)", nome: config.name })
    envLog.info({ name: config.name, serverId }, "[environments] Recriação pendente do builder concluída")
    await publishBuilder(serverId)
    return true
}

/**
 * Recriação adiada por um build: roda quando nenhum build está em andamento (tick do agendador e motor
 * da fila do build), em cada servidor com pendência (OPE-242). Só no processo original (as prévias das
 * mesas não mexem no Docker do host).
 */
export async function runPendingBuilderRecreate(run: HostRunner = runEnvHost): Promise<boolean> {
    if (isPreviewInstance()) return false
    let recreated = await runPendingFor(null, run)
    await environmentsDb()
    const remotes = await EnvironmentServer.find({ kind: { $ne: "opex" }, builderPending: { $ne: null } }).select({ _id: 1 }).lean<Pick<IEnvironmentServer, "_id">[]>()
    for (const doc of remotes ?? []) if (await runPendingFor(String(doc._id), run)) recreated = true
    return recreated
}
