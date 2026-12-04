/**
 * Regras de acesso e ordem dos murais compartilhados (OPE-256, módulo PURO). Ver `aicontext/modules/murals.md`,
 * "Compartilhamento".
 *
 * - O acesso é só `agentIds`: o dono pode tirar qualquer agente, inclusive o criador (decisão do dono), mas o mural
 *   precisa manter ao menos um agente — tirar de todos é excluir.
 * - A posição da aba é por agente (`tabOrder[agentId]`); sem posição para o agente, vale o `order` legado (OPE-255).
 */

export class MuralAccessError extends Error {
    readonly code = "MURAL_ACCESS_EMPTY"
    constructor() {
        super("Um mural precisa de ao menos um agente com acesso: para tirá-lo de todos, exclua o mural.")
        this.name = "MuralAccessError"
    }
}

/** Diferença entre o acesso atual e o próximo (ids como texto, sem repetição, na ordem recebida). */
export function diffAccess(current: readonly string[], next: readonly string[]): { added: string[]; removed: string[]; next: string[] } {
    const unique = [...new Set(next.map(String))]
    if (!unique.length) throw new MuralAccessError()
    const before = new Set(current.map(String))
    const after = new Set(unique)
    return { added: unique.filter((id) => !before.has(id)), removed: [...before].filter((id) => !after.has(id)), next: unique }
}

/** Posição da aba do mural para o agente. */
export function tabOrderOf(doc: { order?: number | null; tabOrder?: Record<string, number> | null }, agentId: string): number {
    const own = doc.tabOrder?.[agentId]
    return typeof own === "number" ? own : (doc.order ?? 0)
}

/** Ordena os murais pela posição no agente (empate: id, estável). */
export function sortByTabOrder<T extends { _id: unknown; order?: number | null; tabOrder?: Record<string, number> | null }>(docs: readonly T[], agentId: string): T[] {
    return [...docs].sort((a, b) => tabOrderOf(a, agentId) - tabOrderOf(b, agentId) || (String(a._id) < String(b._id) ? -1 : 1))
}

/**
 * O que mudou na edição de um mural pelo dono (OPE-256): só os campos alterados em relação ao que ele viu ao abrir; com
 * acesso alterado, vai junto o acesso visto (`agentIdsEsperados`), para o servidor recusar se ele mudou em outra sessão.
 * Sem mudança, `null`.
 */
export function muralEditPatch(
    initial: { nome: string; descricao: string; agentIds: readonly string[] },
    values: { nome: string; descricao: string; agentIds: readonly string[] },
): { nome?: string; descricao?: string; agentIds?: string[]; agentIdsEsperados?: string[] } | null {
    const patch: { nome?: string; descricao?: string; agentIds?: string[]; agentIdsEsperados?: string[] } = {}
    if (values.nome.trim() !== initial.nome.trim()) patch.nome = values.nome
    if (values.descricao.trim() !== initial.descricao.trim()) patch.descricao = values.descricao
    const before = new Set(initial.agentIds)
    if (values.agentIds.length !== before.size || values.agentIds.some((id) => !before.has(id))) {
        patch.agentIds = [...values.agentIds]
        patch.agentIdsEsperados = [...initial.agentIds]
    }
    return Object.keys(patch).length ? patch : null
}

/** Posições novas de um agente a partir da lista de ids na ordem nova (só os murais que o agente vê). */
export function reorderPositions(visible: readonly string[], ids: readonly string[]): Record<string, number> | null {
    const set = new Set(visible)
    if (ids.length !== visible.length || new Set(ids).size !== ids.length || ids.some((id) => !set.has(id))) return null
    return Object.fromEntries(ids.map((id, index) => [id, index]))
}
