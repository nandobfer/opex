/**
 * Resumo da estrutura dos dados de um mural (OPE-255, módulo PURO): quando a leitura passa do limite de saída da
 * ferramenta, o agente recebe as chaves e os tamanhos das listas (até 2 níveis) para ler por caminho.
 */

export type MuralShape = string | { [key: string]: MuralShape } | { lista: number; item?: MuralShape }

export function muralShape(value: unknown, depth = 2): MuralShape {
    if (Array.isArray(value)) return depth > 0 && value.length ? { lista: value.length, item: muralShape(value[0], depth - 1) } : { lista: value.length }
    if (value !== null && typeof value === "object") {
        if (depth <= 0) return `objeto (${Object.keys(value).length} chaves)`
        const out: { [key: string]: MuralShape } = {}
        const keys = Object.keys(value)
        for (const key of keys.slice(0, 50)) out[key] = muralShape((value as Record<string, unknown>)[key], depth - 1)
        if (keys.length > 50) out["…"] = `mais ${keys.length - 50} chaves`
        return out
    }
    if (typeof value === "string") return `texto (${value.length})`
    return value === null ? "null" : typeof value
}
