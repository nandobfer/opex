import { randomUUID } from "node:crypto"
import { isValidObjectId } from "mongoose"
import type { HostRunner } from "@/features/local-docker/server/shell"
import { jobAliveAt } from "./access"
import { Environment, EnvironmentDeploy, type IEnvironment, type IEnvironmentDeploy } from "./models"
import { envLog } from "./settings"

/**
 * Reserva de um ambiente no banco (OPE-265): impede que Levantar/Derrubar/Reiniciar e o início de um deploy se sobreponham
 * entre processos (produção, prévias e instâncias dividem o banco; o `busy()` de cada processo não enxerga os outros).
 *
 * - A ação no host reivindica a reserva com escrita condicional (só de preparação, sem job) e, com ela, relê o último
 *   deploy; logo antes do disparo prende à reserva o id do job, o servidor e a identidade do destino (`recordLockJob`): em andamento (de qualquer processo, inclusive à espera de retomada) = recusa. Segura a
 *   reserva até saber o fim do comando. Se o resultado ficar desconhecido (a conexão caiu depois de o job ser disparado), a
 *   reserva **fica**: o job destacado pode seguir no host.
 * - O deploy reivindica a mesma reserva só enquanto cria o registro `running` e grava o `lastDeployId`; depois dele, o
 *   próprio registro bloqueia as ações (a retomada segue o mesmo registro, sem reserva nova).
 * - Reserva vencida com um job registrado só é tomada depois de conferir no host que o job não roda mais
 *   (`detachedAliveCommand`); sem resposta do host, conta como vivo. Sem job (o início de um deploy), vence sozinha.
 * - Quem não consegue a reserva não executa. A liberação só apaga a reserva do próprio dono, e uma falha ao liberar só vai
 *   para o log (a reserva vence sozinha; nunca derruba o fluxo que já terminou).
 */

export type EnvironmentLockKind = "action" | "deploy"

export interface EnvironmentLockJob {
    jobId: string
    serverId: string | null
    /**
     * Identidade do destino em que o job foi disparado (hash de máquina, conta e `$HOME`, `readJobLocation`), gravada
     * antes do disparo. Sem ela (ou com o destino atual diferente) a sondagem responde "vivo".
     */
    jobLocation?: string | null
}

export type EnvironmentLock = { owner: string; kind: EnvironmentLockKind; until: Date } & Partial<EnvironmentLockJob>

/** Validade da reserva: acima do tempo máximo do comando no host (5 min) mais a preparação. */
export const ENVIRONMENT_LOCK_TTL_MS: Record<EnvironmentLockKind, number> = { action: 10 * 60_000, deploy: 2 * 60_000 }

/** O job da reserva ainda roda no host? Falha ao perguntar = vivo (na dúvida, a reserva continua). */
export type JobAliveProbe = (job: EnvironmentLockJob) => Promise<boolean>

/**
 * Pergunta ao host do servidor do job, conferindo que o destino de agora é o mesmo do disparo (`jobAliveAt`): o servidor
 * salvo com outro usuário ou `$HOME` não enxerga a pasta do job e diria "acabou"; aí o resultado fica desconhecido (vivo).
 */
export function hostJobProbe(runnerFor: (serverId: string | null) => HostRunner): JobAliveProbe {
    return async (job) => {
        try {
            return await jobAliveAt(runnerFor(job.serverId), job.jobId, job.jobLocation ?? null)
        } catch {
            return true
        }
    }
}

/**
 * Prende o job à reserva deste dono, imediatamente antes do disparo: id, servidor e identidade do destino juntos, numa
 * gravação condicional que exige a reserva de preparação **ainda válida** e sem job, e renova a validade. Até aqui a
 * reserva é só de preparação e vence sozinha se o processo cair no meio; vencida (outro pode estar tomando-a), o job não
 * é preso e nada deve ser disparado (`false`).
 */
export async function recordLockJob(id: string, owner: string, job: EnvironmentLockJob & { jobLocation: string }, now = new Date()): Promise<boolean> {
    const result = await Environment.updateOne(
        { _id: id, "actionLock.owner": owner, "actionLock.until": { $gte: now }, "actionLock.jobId": null },
        { $set: { "actionLock.jobId": job.jobId, "actionLock.serverId": job.serverId, "actionLock.jobLocation": job.jobLocation, "actionLock.until": new Date(now.getTime() + ENVIRONMENT_LOCK_TTL_MS.action) } },
    )
    return result.matchedCount > 0
}

/** Reivindica a reserva do ambiente; devolve o dono (para liberar) ou `null` quando outro já a tem. */
export async function claimEnvironmentLock(id: string, kind: EnvironmentLockKind, options: { job?: EnvironmentLockJob; isJobAlive?: JobAliveProbe; now?: Date } = {}): Promise<string | null> {
    const now = options.now ?? new Date()
    const owner = randomUUID()
    const lock: EnvironmentLock = { owner, kind, until: new Date(now.getTime() + ENVIRONMENT_LOCK_TTL_MS[kind]), ...(options.job ?? {}) }
    if ((await Environment.updateOne({ _id: id, actionLock: null }, { $set: { actionLock: lock } })).matchedCount > 0) return owner
    const current = (await Environment.findById(id).select({ actionLock: 1 }).lean<Pick<IEnvironment, "actionLock"> | null>())?.actionLock as EnvironmentLock | null | undefined
    if (!current) return (await Environment.updateOne({ _id: id, actionLock: null }, { $set: { actionLock: lock } })).matchedCount > 0 ? owner : null
    if (new Date(current.until).getTime() >= now.getTime()) return null
    // Vencida: com um job registrado, só depois de o host dizer que ele terminou (sem conferir, continua ocupada).
    if (current.jobId) {
        const alive = options.isJobAlive ? await options.isJobAlive({ jobId: current.jobId, serverId: current.serverId ?? null, jobLocation: current.jobLocation ?? null }) : true
        if (alive) return null
    }
    // A tomada só vale sobre o estado lido: o mesmo dono, a mesma validade e o mesmo job (ou nenhum). Um job preso no meio
    // (`recordLockJob` renova a validade e grava o id) faz a gravação não casar, e a reserva continua com ele.
    const taken = await Environment.updateOne({ _id: id, "actionLock.owner": current.owner, "actionLock.until": new Date(current.until), "actionLock.jobId": current.jobId ?? null }, { $set: { actionLock: lock } })
    return taken.matchedCount > 0 ? owner : null
}

/** Libera a reserva, só se ainda for deste dono. Falha ao gravar só vai para o log: a reserva vence sozinha. */
export async function releaseEnvironmentLock(id: string, owner: string): Promise<void> {
    try {
        await Environment.updateOne({ _id: id, "actionLock.owner": owner }, { $set: { actionLock: null } })
    } catch (error) {
        envLog.warn({ id, reason: error instanceof Error ? error.message : "erro desconhecido" }, "[environments] Não foi possível liberar a reserva do ambiente; ela vence sozinha")
    }
}

/** O último deploy do ambiente está em andamento no banco, relido agora (vale para qualquer processo). */
export async function hasRunningDeploy(id: string): Promise<boolean> {
    const env = await Environment.findById(id).select({ lastDeployId: 1 }).lean<Pick<IEnvironment, "lastDeployId"> | null>()
    const lastId = env?.lastDeployId
    if (!lastId || !isValidObjectId(lastId)) return false
    const deploy = await EnvironmentDeploy.findById(lastId).select({ status: 1 }).lean<Pick<IEnvironmentDeploy, "status"> | null>()
    return deploy?.status === "running"
}
