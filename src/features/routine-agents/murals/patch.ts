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

/** Acrescenta; devolve o valor que foi sobrescrito (chave de objeto que já existia), para o orçamento de tamanho. */
function add(root: Root, path: string, value: MuralJson): MuralJson | undefined {
    const segments = parsePointer(path)
    if (!segments.length) {
        const previous = root.value
        root.value = value
        return previous
    }
    const { parent, key } = parentOf(root.value, segments)
    if (Array.isArray(parent)) {
        if (SELECTOR.test(key)) throw new Error("`add` não aceita [campo=valor] no fim do caminho: use `replace` para trocar o item ou `-` para acrescentar")
        parent.splice(indexIn(parent, key, true), 0, value)
        return undefined
    }
    const previous = hasOwn(parent, key) ? parent[key] : undefined
    setOwn(parent, key, value)
    return previous
}

function remove(root: Root, path: string): MuralJson {
    const segments = parsePointer(path)
    if (!segments.length) throw new Error("a raiz não pode ser removida")
    const { parent, key } = parentOf(root.value, segments)
    if (Array.isArray(parent)) return parent.splice(indexIn(parent, key, false), 1)[0]!
    if (!hasOwn(parent, key)) throw new Error(`a chave "${key}" não existe`)
    const removed = parent[key]!
    delete parent[key]
    return removed
}

/** Troca; devolve o valor anterior (orçamento de tamanho). */
function replace(root: Root, path: string, value: MuralJson): MuralJson {
    const segments = parsePointer(path)
    if (!segments.length) {
        const previous = root.value
        root.value = value
        return previous
    }
    const { parent, key } = parentOf(root.value, segments)
    if (Array.isArray(parent)) {
        const index = indexIn(parent, key, false)
        const previous = parent[index]!
        parent[index] = value
        return previous
    }
    if (!hasOwn(parent, key)) throw new Error(`a chave "${key}" não existe (use \`add\` para criar)`)
    const previous = parent[key]!
    setOwn(parent, key, value)
    return previous
}

/** Tamanho do JSON de um valor (caracteres; o servidor confere os bytes exatos no fim). */
const sizeOf = (value: MuralJson | undefined) => (value === undefined ? 0 : (JSON.stringify(value) ?? "").length)

export interface MuralPatchOptions {
    /** Teto do tamanho dos dados durante o lote (padrão: o limite dos dados do mural). */
    maxSize?: number
}

/**
 * Aplica o lote sobre uma CÓPIA dos dados e devolve o resultado. Erro em qualquer operação → `MuralPatchError` com o
 * índice e o motivo (o original fica intacto).
 */
export function applyMuralPatch(data: MuralJson, ops: readonly MuralPatchOp[], options: MuralPatchOptions = {}): MuralJson {
    const maxSize = options.maxSize ?? MURAL_DATA_MAX_BYTES
    const root: Root = { value: clone(data) }
    // Orçamento de tamanho ao longo do lote: confere ANTES de materializar o valor novo, para um lote de cópias que
    // dobram a cada passo parar no primeiro estouro (sem travar o navegador nem esgotar a memória do servidor).
    let size = sizeOf(root.value)
    const grow = (index: number, added: number) => {
        const next = size + added
        if (next > maxSize)
            throw new MuralPatchError(index, "MURAL_DATA_TOO_LARGE", `os dados passariam de ${formatKb(maxSize)} (ficariam com cerca de ${formatKb(next)}): guarde só o que o mural mostra`)
        size = next
    }
    ops.forEach((op, index) => {
        try {
            switch (op.op) {
                case "add": {
                    const value = asJson(op.value)
                    grow(index, sizeOf(value))
                    size -= sizeOf(add(root, op.path, value))
                    break
                }
                case "replace": {
                    const value = asJson(op.value)
                    grow(index, sizeOf(value))
                    size -= sizeOf(replace(root, op.path, value))
                    break
                }
                case "remove":
                    size -= sizeOf(remove(root, op.path))
                    break
                case "move": {
                    if (op.path === op.from) break
                    if (op.path.startsWith(`${op.from}/`)) throw new Error("não dá para mover um valor para dentro dele mesmo")
                    add(root, op.path, remove(root, op.from))
                    break
                }
                case "copy": {
                    const source = getAtPointer(root.value, op.from)
                    grow(index, sizeOf(source))
                    size -= sizeOf(add(root, op.path, clone(source)))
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

/** Tamanho em bytes (UTF-8) do JSON. */
export const jsonBytes = (json: string) => new TextEncoder().encode(json).length
