import { createHash } from "node:crypto"
import type { IEnvironmentDeploy } from "./models"

type Pending = NonNullable<IEnvironmentDeploy["unclaimedVolumes"]>

/**
 * Id da pendência de volumes sem dono de um deploy (OPE-242). As gravadas desde a rodada 8 têm um UUID aleatório; as
 * anteriores, sem ele, ganham um id estável derivado do deploy, do servidor e do conjunto de volumes (nome e criação),
 * no formato de UUID: a mesma pendência sempre dá o mesmo id, e qualquer mudança no servidor ou nos volumes dá outro.
 */
export function pendingIdOf(deployId: string, pending: Pick<Pending, "id" | "serverId" | "volumes">): string {
    if (pending.id) return pending.id
    const volumes = pending.volumes.map((volume) => `${volume.name}\u0000${volume.createdAt}`).sort()
    const hex = createHash("sha256")
        .update(JSON.stringify([deployId, pending.serverId ?? null, volumes]))
        .digest("hex")
    // Versão 5 e variante RFC 4122, para o mesmo validador de UUID das pendências novas.
    const variant = ((parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16)
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}
