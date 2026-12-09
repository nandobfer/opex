import { randomUUID } from "node:crypto"
import { isValidObjectId } from "mongoose"
import { Environment, EnvironmentDeploy, type IEnvironment, type IEnvironmentDeploy } from "./models"

/**
 * Reserva de um ambiente no banco (OPE-265): impede que Levantar/Derrubar/Reiniciar e o início de um deploy se sobreponham
 * entre processos (produção, prévias e instâncias dividem o banco; o `busy()` de cada processo não enxerga os outros).
 *
 * - A ação no host reivindica a reserva com escrita condicional (livre ou vencida) e, já com ela, relê o último deploy: em
 *   andamento (de qualquer processo, inclusive à espera de retomada) = recusa. Segura a reserva até o comando terminar.
 * - O deploy reivindica a mesma reserva só enquanto cria o registro `running` e grava o `lastDeployId`; depois dele, o
 *   próprio registro bloqueia as ações (a retomada segue o mesmo registro, sem reserva nova).
 * - Quem não consegue a reserva não executa. A liberação só apaga a reserva do próprio dono; uma reserva de um processo
 *   que morreu vence sozinha (`until`), sempre depois do tempo máximo do comando.
 */

export type EnvironmentLockKind = "action" | "deploy"

/** Validade da reserva: acima do tempo máximo do comando no host (5 min) mais a preparação. */
export const ENVIRONMENT_LOCK_TTL_MS: Record<EnvironmentLockKind, number> = { action: 10 * 60_000, deploy: 2 * 60_000 }

/** Reivindica a reserva do ambiente; devolve o dono (para liberar) ou `null` quando outro já a tem. */
export async function claimEnvironmentLock(id: string, kind: EnvironmentLockKind, now = new Date()): Promise<string | null> {
    const owner = randomUUID()
    const result = await Environment.updateOne({ _id: id, $or: [{ actionLock: null }, { "actionLock.until": { $lt: now } }] }, { $set: { actionLock: { owner, kind, until: new Date(now.getTime() + ENVIRONMENT_LOCK_TTL_MS[kind]) } } })
    return result.matchedCount > 0 ? owner : null
}

/** Libera a reserva, só se ainda for deste dono (uma vencida e tomada por outro fica com ele). */
export async function releaseEnvironmentLock(id: string, owner: string): Promise<void> {
    await Environment.updateOne({ _id: id, "actionLock.owner": owner }, { $set: { actionLock: null } })
}

/** O último deploy do ambiente está em andamento no banco, relido agora (vale para qualquer processo). */
export async function hasRunningDeploy(id: string): Promise<boolean> {
    const env = await Environment.findById(id).select({ lastDeployId: 1 }).lean<Pick<IEnvironment, "lastDeployId"> | null>()
    const lastId = env?.lastDeployId
    if (!lastId || !isValidObjectId(lastId)) return false
    const deploy = await EnvironmentDeploy.findById(lastId).select({ status: 1 }).lean<Pick<IEnvironmentDeploy, "status"> | null>()
    return deploy?.status === "running"
}
