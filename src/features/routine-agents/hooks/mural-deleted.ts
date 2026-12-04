/**
 * Murais excluídos vistos nesta aba do navegador (OPE-256): marcados pelo evento `routine-mural-deleted` e pela exclusão
 * feita na tela, para a aba aberta dizer "foi excluído" em vez de "não está mais neste agente" quando o mural some da
 * lista. Só memória do cliente (nada de servidor nem de cache).
 */

const deleted = new Set<string>()

export const markMuralDeleted = (id: string) => void deleted.add(id)
export const wasMuralDeleted = (id: string) => deleted.has(id)
