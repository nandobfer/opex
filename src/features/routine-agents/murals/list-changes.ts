import type { MuralSummaryDto } from "./types"

/**
 * Mudanças na lista de murais de um agente com a página aberta (OPE-256, módulo PURO): murais que apareceram (criados
 * pelo próprio agente ou compartilhados com ele) e os que sumiram (excluídos ou com o acesso retirado).
 */

export type MuralAppeared = { id: string; name: string; kind: "created"; author: string } | { id: string; name: string; kind: "shared" }

export function muralListChanges(known: ReadonlyMap<string, string>, next: readonly MuralSummaryDto[], agentId: string): { appeared: MuralAppeared[]; gone: { id: string; name: string }[] } {
    const nextIds = new Set(next.map((mural) => mural.id))
    const appeared: MuralAppeared[] = next
        .filter((mural) => !known.has(mural.id))
        .map((mural) =>
            mural.createdBy.kind === "agent" && mural.createdBy.agentId === agentId
                ? { id: mural.id, name: mural.name, kind: "created", author: mural.createdBy.agentName ?? "O agente" }
                : { id: mural.id, name: mural.name, kind: "shared" },
        )
    const gone = [...known].filter(([id]) => !nextIds.has(id)).map(([id, name]) => ({ id, name }))
    return { appeared, gone }
}

/** Texto do toast de um mural que apareceu. */
export const appearedToast = (item: MuralAppeared) => (item.kind === "created" ? `${item.author} criou o mural "${item.name}"` : `O mural "${item.name}" agora aparece neste agente`)

/** Texto do toast quando o mural aberto some (excluído ou sem acesso). */
export const goneToast = (name: string, deleted: boolean) => (deleted ? `O mural "${name}" foi excluído` : `O mural "${name}" não está mais neste agente`)
