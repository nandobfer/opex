import type { MuralAuthorDto } from "./types"

/**
 * Autor de uma alteração ou criação de mural como complemento ("por você", "pelo Agente Opex", "por Agente X"), usado no
 * cabeçalho da aba, nos selos da seção Murais e no histórico do layout (OPE-255/256, módulo PURO).
 */
export function muralAuthorPhrase(author: MuralAuthorDto | null): string {
    if (!author) return "por autor não registrado"
    if (author.kind === "system") return `por Opex (${author.reason})`
    if (author.kind === "agent") return `por ${author.agentName ?? "um agente rotineiro"}`
    if (author.via === "opex") return "pelo Agente Opex"
    if (author.via === "maddox") return "pelo Maddox"
    if (author.via === "token") return author.tokenName ? `por um token (${author.tokenName})` : "por um token"
    return "por você"
}
