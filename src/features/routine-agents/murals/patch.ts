/**
 * Operações nos dados de um mural (OPE-255, D2, módulo PURO). JSON Patch (RFC 6902: `add`, `remove`, `replace`,
 * `move`, `copy`, `test`) com uma extensão no caminho: o segmento `[campo=valor]` escolhe, numa lista, o item cujo
 * `campo` vale `valor` (comparado como texto). Assim um card é achado pelo id, e não pelo índice, que muda quando
 * dois autores escrevem ao mesmo tempo. O lote é atômico: a entrada não é mutada e qualquer falha descarta tudo.
 */

import { MURAL_DATA_MAX_BYTES, formatKb } from "./limits"

export type MuralJson = null | boolean | number | string | MuralJson[] | { [key: string]: MuralJson }

export type MuralPatchOp =
    | { op: "add"; path: string; value: unknown }
    | { op: "replace"; path: string; value: unknown }
    | { op: "test"; path: string; value: unknown }
    | { op: "remove"; path: string }
    | { op: "move"; from: string; path: string }
    | { op: "copy"; from: string; path: string }

export type MuralPatchErrorCode = "MURAL_PATCH_INVALID" | "MURAL_TEST_FAILED" | "MURAL_DATA_TOO_LARGE"

export class MuralPatchError extends Error {
    constructor(
        readonly index: number,
        readonly code: MuralPatchErrorCode,
        reason: string,
    ) {
        super(`Operação ${index + 1}: ${reason}`)
        this.name = "MuralPatchError"
    }
}

type Container = MuralJson[] | { [key: string]: MuralJson }
const SELECTOR = /^\[([^=\]]+)=(.*)\]$/

const isObject = (value: unknown): value is { [key: string]: MuralJson } => typeof value === "object" && value !== null && !Array.isArray(value)

/** Segmentos do ponteiro (`""` = a raiz). */
export function parsePointer(path: string): string[] {
    if (path === "" || path === "/") return path === "" ? [] : [""]
    if (!path.startsWith("/")) throw new Error(`caminho "${path}" deve começar com "/" (ex.: /colunas/0)`)
    return path
        .slice(1)
        .split("/")
        .map((segment) => segment.replace(/~1/g, "/").replace(/~0/g, "~"))
}

/** Índice de um segmento numa lista: número, `[campo=valor]` ou (só em `add`) `-`. */
function indexIn(list: MuralJson[], segment: string, allowEnd: boolean): number {
    if (allowEnd && segment === "-") return list.length
    const selector = SELECTOR.exec(segment)
    if (selector) {
        const [, field, wanted] = selector
        const index = list.findIndex((item) => isObject(item) && hasOwn(item, field!) && String(item[field!]) === wanted)
        if (index < 0) throw new Error(`nenhum item da lista tem ${field} = "${wanted}"`)
        return index
    }
    if (!/^(0|[1-9]\d*)$/.test(segment)) throw new Error(`"${segment}" não é índice de lista (use um número, - ou [campo=valor])`)
    const index = Number(segment)
    if (index > list.length || (!allowEnd && index >= list.length)) throw new Error(`índice ${index} fora da lista (tamanho ${list.length})`)
    return index
}

function child(container: MuralJson, segment: string): MuralJson {
    if (Array.isArray(container)) return container[indexIn(container, segment, false)]!
    if (isObject(container)) {
        if (!Object.prototype.hasOwnProperty.call(container, segment)) throw new Error(`a chave "${segment}" não existe`)
        return container[segment]!
    }
    throw new Error(`"${segment}" está dentro de um valor que não é objeto nem lista`)
}

/** Valor num caminho (sem cópia). Lança quando não existe. */
export function getAtPointer(data: MuralJson, path: string): MuralJson {
    let node = data
    for (const segment of parsePointer(path)) node = child(node, segment)
    return node
}

function parentOf(data: MuralJson, segments: string[]): { parent: Container; key: string } {
    if (!segments.length) throw new Error("a raiz não pode ser usada aqui")
    let node = data
    for (const segment of segments.slice(0, -1)) node = child(node, segment)
    if (!Array.isArray(node) && !isObject(node)) throw new Error("o destino está dentro de um valor que não é objeto nem lista")
    return { parent: node, key: segments[segments.length - 1]! }
}

const clone = <T>(value: T): T => (value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T))

function asJson(value: unknown): MuralJson {
    if (value === undefined) throw new Error("falta `value`")
    return clone(value) as MuralJson
}

export function jsonEqual(a: unknown, b: unknown): boolean {
    if (a === b) return true
    if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((item, index) => jsonEqual(item, b[index]))
    if (isObject(a) && isObject(b)) {
        const keys = Object.keys(a)
        return keys.length === Object.keys(b).length && keys.every((key) => Object.prototype.hasOwnProperty.call(b, key) && jsonEqual(a[key], b[key]))
    }
    return false
}

type Root = { value: MuralJson }

const hasOwn = (target: object, key: string) => Object.prototype.hasOwnProperty.call(target, key)

/** Grava como propriedade PRÓPRIA (uma chave JSON `__proto__` não aciona o setter herdado). */
function setOwn(target: { [key: string]: MuralJson }, key: string, value: MuralJson): void {
    Object.defineProperty(target, key, { value, writable: true, enumerable: true, configurable: true })
}

const encoder = new TextEncoder()
/** Bytes (UTF-8) do JSON de um valor, exatamente como ele entra no JSON final (`JSON.stringify` sem espaços). */
const bytesOf = (value: MuralJson) => encoder.encode(JSON.stringify(value) ?? "null").length
/** Bytes de uma chave de objeto no JSON (`"chave":`). */
const keyBytes = (key: string) => encoder.encode(JSON.stringify(key)).length + 1

/** Confere o tamanho que os dados TERIAM com a variação (lança se passar do teto) e a registra. */
type Budget = (delta: number) => void

/**
 * Acrescenta. O tamanho resultante é calculado ANTES de materializar o valor (`make`, que só roda depois da
 * conferência: uma cópia não é clonada se estourar), descontando o valor sobrescrito e contando chave e separadores.
 */
function add(root: Root, path: string, make: () => MuralJson, valueBytes: number, budget: Budget): void {
    const segments = parsePointer(path)
    if (!segments.length) {
        budget(valueBytes - bytesOf(root.value))
        root.value = make()
        return
    }
    const { parent, key } = parentOf(root.value, segments)
    if (Array.isArray(parent)) {
        if (SELECTOR.test(key)) throw new Error("`add` não aceita [campo=valor] no fim do caminho: use `replace` para trocar o item ou `-` para acrescentar")
        const index = indexIn(parent, key, true)
        budget(valueBytes + (parent.length > 0 ? 1 : 0))
        parent.splice(index, 0, make())
        return
    }
    if (hasOwn(parent, key)) budget(valueBytes - bytesOf(parent[key]!))
    else budget(keyBytes(key) + valueBytes + (Object.keys(parent).length > 0 ? 1 : 0))
    setOwn(parent, key, make())
}

/** Remove e devolve o valor removido (o espaço dele, da chave e do separador volta ao orçamento). */
function remove(root: Root, path: string, budget: Budget): MuralJson {
    const segments = parsePointer(path)
    if (!segments.length) throw new Error("a raiz não pode ser removida")
    const { parent, key } = parentOf(root.value, segments)
    if (Array.isArray(parent)) {
        const index = indexIn(parent, key, false)
        const removed = parent[index]!
        budget(-(bytesOf(removed) + (parent.length > 1 ? 1 : 0)))
        parent.splice(index, 1)
        return removed
    }
    if (!hasOwn(parent, key)) throw new Error(`a chave "${key}" não existe`)
    const removed = parent[key]!
    budget(-(keyBytes(key) + bytesOf(removed) + (Object.keys(parent).length > 1 ? 1 : 0)))
    delete parent[key]
    return removed
}

/** Troca: o tamanho resultante desconta o valor anterior antes de conferir o teto. */
function replace(root: Root, path: string, value: MuralJson, valueBytes: number, budget: Budget): void {
    const segments = parsePointer(path)
    if (!segments.length) {
        budget(valueBytes - bytesOf(root.value))
        root.value = value
        return
    }
    const { parent, key } = parentOf(root.value, segments)
    if (Array.isArray(parent)) {
        const index = indexIn(parent, key, false)
        budget(valueBytes - bytesOf(parent[index]!))
        parent[index] = value
        return
    }
    if (!hasOwn(parent, key)) throw new Error(`a chave "${key}" não existe (use \`add\` para criar)`)
    budget(valueBytes - bytesOf(parent[key]!))
    setOwn(parent, key, value)
}

export interface MuralPatchOptions {
    /** Teto dos dados em bytes (JSON em UTF-8) durante o lote (padrão: o limite dos dados do mural). */
    maxSize?: number
}

/**
 * Aplica o lote sobre uma CÓPIA dos dados e devolve o resultado. Erro em qualquer operação → `MuralPatchError` com o
 * índice e o motivo (o original fica intacto).
 *
 * Orçamento de tamanho: o tamanho exato dos dados (bytes do JSON em UTF-8, com chaves e separadores) é acompanhado
 * operação a operação e conferido ANTES de materializar o valor novo, descontando o que ele substitui. Uma troca que
 * deixa os dados abaixo do teto passa; um lote de cópias que dobram a cada passo para no primeiro estouro.
 */
export function applyMuralPatch(data: MuralJson, ops: readonly MuralPatchOp[], options: MuralPatchOptions = {}): MuralJson {
    const maxSize = options.maxSize ?? MURAL_DATA_MAX_BYTES
    const root: Root = { value: clone(data) }
    let size = bytesOf(root.value)
    ops.forEach((op, index) => {
        const budget: Budget = (delta) => {
            const next = size + delta
            if (delta > 0 && next > maxSize)
                throw new MuralPatchError(index, "MURAL_DATA_TOO_LARGE", `os dados ficariam com ${formatKb(next)} (limite ${formatKb(maxSize)}): guarde só o que o mural mostra`)
            size = next
        }
        try {
            switch (op.op) {
                case "add": {
                    const value = asJson(op.value)
                    add(root, op.path, () => value, bytesOf(value), budget)
                    break
                }
                case "replace": {
                    const value = asJson(op.value)
                    replace(root, op.path, value, bytesOf(value), budget)
                    break
                }
                case "remove":
                    remove(root, op.path, budget)
                    break
                case "move": {
                    if (op.path === op.from) break
                    if (op.path.startsWith(`${op.from}/`)) throw new Error("não dá para mover um valor para dentro dele mesmo")
                    const moved = remove(root, op.from, budget)
                    add(root, op.path, () => moved, bytesOf(moved), budget)
                    break
                }
                case "copy": {
                    const source = getAtPointer(root.value, op.from)
                    add(root, op.path, () => clone(source), bytesOf(source), budget)
                    break
                }
                case "test": {
                    let current: MuralJson
                    try {
                        current = getAtPointer(root.value, op.path)
                    } catch (error) {
                        throw new MuralPatchError(index, "MURAL_TEST_FAILED", `test falhou: ${error instanceof Error ? error.message : String(error)}`)
                    }
                    if (!jsonEqual(current, op.value)) throw new MuralPatchError(index, "MURAL_TEST_FAILED", `test falhou: o valor em ${op.path || "/"} é diferente do esperado`)
                    break
                }
            }
        } catch (error) {
            if (error instanceof MuralPatchError) throw error
            throw new MuralPatchError(index, "MURAL_PATCH_INVALID", `${op.op} ${op.path}: ${error instanceof Error ? error.message : String(error)}`)
        }
    })
    return root.value
}

/** Bytes (UTF-8) do JSON de um valor, o mesmo cálculo do orçamento (exportado para os testes). */
export const muralJsonBytes = (value: MuralJson) => bytesOf(value)

/** Tamanho em bytes (UTF-8) do JSON. */
export const jsonBytes = (json: string) => new TextEncoder().encode(json).length
