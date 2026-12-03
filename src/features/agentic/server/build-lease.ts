import { randomBytes } from "node:crypto"
import { dbConnect } from "@/lib/db"
import { BuildLease } from "@/lib/db/models/BuildLease"

/**
 * Reserva compartilhada de uma fila de build (OPE-242, servidores remotos dos Ambientes): a fila em memória só serializa
 * dentro do processo; a reserva no banco vale entre processos (produção e prévias no mesmo banco). Prazo curto renovado
 * pelo dono. A reserva leva o id do job remoto do build: vencida (o dono reiniciou), ela só passa para **outro** job
 * depois de o job dela terminar no servidor; o mesmo job (a retomada do deploy) a retoma na hora.
 */

/** Prazo da reserva (renovada a cada terço dele enquanto o build roda). */
export const BUILD_LEASE_TTL_MS = 60_000

/** Dono único deste processo + vez. */
export const newLeaseOwner = () => `${process.pid}-${randomBytes(6).toString("hex")}`

const isDuplicate = (error: unknown) => (error as { code?: number })?.code === 11000

export interface LeaseJob {
    /** Job remoto deste build (o detached do passo). */
    jobId?: string | null
    /** Identidade do host, conta e HOME que guardam o job. */
    jobLocation?: string | null
    /** Conta SSH que iniciou o job (só para o diagnóstico de uma reserva que a conta atual não consegue conferir). */
    jobAccount?: string | null
    /** O job da reserva vencida ainda roda no servidor? (erro = não dá para saber: trata como vivo e espera). */
    isJobAlive?: (jobId: string) => Promise<boolean>
}

/**
 * Reserva vencida de um job que a conta atual não consegue conferir (OPE-242, F11): a conta SSH do servidor mudou, ou a
 * reserva é antiga e não guardou onde o job roda. Esperar seria para sempre: a fila para com o diagnóstico, e o dono a
 * libera explicitamente (`releaseStaleBuildLease`) depois de conferir no servidor que o job terminou.
 */
export class BuildQueueBlockedError extends Error {
    readonly code = "BUILD_QUEUE_BLOCKED"
    constructor(
        readonly jobId: string,
        readonly jobAccount: string | null,
    ) {
        super(
            `A fila do build deste servidor está presa a um build anterior (job ${jobId}${jobAccount ? `, iniciado pela conta SSH ${jobAccount}` : ""}) que a conta SSH atual não consegue conferir. Confira no servidor${jobAccount ? `, com a conta ${jobAccount},` : ""} que o job terminou (a pasta ~/.cache/opex/jobs/${jobId} não existe ou tem o arquivo exit) e use "Liberar a fila" no Builder do servidor (Ambientes › Servidores).`,
        )
        this.name = "BuildQueueBlockedError"
    }
}

/** Reserva vencida de um job (a que "Liberar a fila" pode tirar). */
export interface StaleBuildLease {
    jobId: string
    jobAccount: string | null
    expiredAt: string
}

/**
 * Tenta reservar a fila. `true` = reservada por `owner`. Uma reserva viva de outro dono, ou vencida com o job dela ainda
 * rodando no servidor (e que não é o job deste build), segura a fila.
 */
export async function acquireBuildLease(key: string, owner: string, job: LeaseJob = {}, ttlMs = BUILD_LEASE_TTL_MS): Promise<boolean> {
    await dbConnect()
    const now = new Date()
    const jobId = job.jobId ?? null
    const jobLocation = job.jobLocation ?? null
    const reservation = () => ({ owner, jobId, jobLocation, jobAccount: job.jobAccount ?? null, expiresAt: new Date(Date.now() + ttlMs) })
    const current = await BuildLease.findOne({ key }).lean()
    if (current) {
        const { expiresAt } = current
        if (current.owner !== owner) {
            if (expiresAt > now) return false
            if (current.jobId) {
                // Ausência em outro HOME (ou uma reserva antiga sem identidade) não prova término, e esperar seria para
                // sempre: para com o diagnóstico e a recuperação explícita.
                if (!jobLocation || current.jobLocation !== jobLocation) throw new BuildQueueBlockedError(current.jobId, current.jobAccount ?? null)
                if (current.jobId !== jobId && (!job.isJobAlive || await job.isJobAlive(current.jobId).catch(() => true))) return false
            }
        }
        // A consulta SSH pode demorar: só toma a versão lida. Se foi renovada, a fila tenta de novo.
        const claimed = await BuildLease.updateOne({ _id: current._id, owner: current.owner, expiresAt }, { $set: reservation() })
        return claimed.matchedCount > 0
    }
    try {
        await BuildLease.create({ key, ...reservation() })
        return true
    } catch (error) {
        if (isDuplicate(error)) return false
        throw error
    }
}

/** Renova o prazo; `false` = a reserva não é mais deste dono (venceu e outro pegou). */
export async function renewBuildLease(key: string, owner: string, ttlMs = BUILD_LEASE_TTL_MS): Promise<boolean> {
    const result = await BuildLease.updateOne({ key, owner }, { $set: { expiresAt: new Date(Date.now() + ttlMs) } })
    return result.matchedCount > 0
}

export async function releaseBuildLease(key: string, owner: string): Promise<void> {
    await BuildLease.deleteOne({ key, owner })
}

/** A reserva vencida de um job, se houver (o Builder do servidor oferece "Liberar a fila"). */
export async function staleBuildLease(key: string): Promise<StaleBuildLease | null> {
    await dbConnect()
    const lease = await BuildLease.findOne({ key, expiresAt: { $lte: new Date() } }).lean()
    if (!lease?.jobId) return null
    return { jobId: lease.jobId, jobAccount: lease.jobAccount ?? null, expiredAt: new Date(lease.expiresAt).toISOString() }
}

/**
 * Libera a fila presa (ação explícita do dono, depois de conferir no servidor que o job terminou): só tira a reserva
 * vencida daquele job; renovada no meio ou de outro job, nada muda. `true` = liberada.
 */
export async function releaseStaleBuildLease(key: string, jobId: string): Promise<boolean> {
    await dbConnect()
    const result = await BuildLease.deleteOne({ key, jobId, expiresAt: { $lte: new Date() } })
    return result.deletedCount > 0
}

/** Há uma reserva viva da fila (de qualquer processo)? */
export async function isBuildLeased(key: string): Promise<boolean> {
    await dbConnect()
    return Boolean(await BuildLease.exists({ key, expiresAt: { $gt: new Date() } }))
}
