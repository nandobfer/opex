/**
 * Operações nos dados de um mural (OPE-255, D2, módulo PURO). JSON Patch (RFC 6902: `add`, `remove`, `replace`,
 * `move`, `copy`, `test`) com uma extensão no caminho: o segmento `[campo=valor]` escolhe, numa lista, o item cujo
 * `campo` vale `valor` (comparado como texto). Assim um card é achado pelo id, e não pelo índice, que muda quando
 * dois autores escrevem ao mesmo tempo. O lote é atômico: a entrada não é mutada e qualquer falha descarta tudo.
 */

export type MuralJson = null | boolean | number | string | MuralJson[] | { [key: string]: MuralJson }

export type MuralPatchOp =
    | { op: "add"; path: string; value: unknown }
    | { op: "replace"; path: string; value: unknown }
    | { op: "test"; path: string; value: unknown }
    | { op: "remove"; path: string }
    | { op: "move"; from: string; path: string }
    | { op: "copy"; from: string; path: string }

export type MuralPatchErrorCode = "MURAL_PATCH_INVALID" | "MURAL_TEST_FAILED"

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
        const index = list.findIndex((item) => isObject(item) && item[field!] !== undefined && String(item[field!]) === wanted)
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

function add(root: Root, path: string, value: MuralJson): void {
    const segments = parsePointer(path)
    if (!segments.length) {
        root.value = value
        return
    }
    const { parent, key } = parentOf(root.value, segments)
    if (Array.isArray(parent)) {
        if (SELECTOR.test(key)) throw new Error("`add` não aceita [campo=valor] no fim do caminho: use `replace` para trocar o item ou `-` para acrescentar")
        parent.splice(indexIn(parent, key, true), 0, value)
    } else parent[key] = value
}

function remove(root: Root, path: string): MuralJson {
    const segments = parsePointer(path)
    if (!segments.length) throw new Error("a raiz não pode ser removida")
    const { parent, key } = parentOf(root.value, segments)
    if (Array.isArray(parent)) return parent.splice(indexIn(parent, key, false), 1)[0]!
    if (!Object.prototype.hasOwnProperty.call(parent, key)) throw new Error(`a chave "${key}" não existe`)
    const removed = parent[key]!
    delete parent[key]
    return removed
}

function replace(root: Root, path: string, value: MuralJson): void {
    const segments = parsePointer(path)
    if (!segments.length) {
        root.value = value
        return
    }
    const { parent, key } = parentOf(root.value, segments)
    if (Array.isArray(parent)) parent[indexIn(parent, key, false)] = value
    else {
        if (!Object.prototype.hasOwnProperty.call(parent, key)) throw new Error(`a chave "${key}" não existe (use \`add\` para criar)`)
        parent[key] = value
    }
}

/**
 * Aplica o lote sobre uma CÓPIA dos dados e devolve o resultado. Erro em qualquer operação → `MuralPatchError` com o
 * índice e o motivo (o original fica intacto).
 */
export function applyMuralPatch(data: MuralJson, ops: readonly MuralPatchOp[]): MuralJson {
    const root: Root = { value: clone(data) }
    ops.forEach((op, index) => {
        try {
            switch (op.op) {
                case "add":
                    add(root, op.path, asJson(op.value))
                    break
                case "replace":
                    replace(root, op.path, asJson(op.value))
                    break
                case "remove":
                    remove(root, op.path)
                    break
                case "move": {
                    if (op.path === op.from) break
                    if (op.path.startsWith(`${op.from}/`)) throw new Error("não dá para mover um valor para dentro dele mesmo")
                    add(root, op.path, remove(root, op.from))
                    break
                }
                case "copy":
                    add(root, op.path, clone(getAtPointer(root.value, op.from)))
                    break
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
