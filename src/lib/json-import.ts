/**
 * Leitura de JSON colado ou enviado em arquivo (módulo PURO, OPE-237 e OPE-257): mensagens de sintaxe em pt-BR com
 * linha e coluna e o caminho dos erros do Zod no formato `agents[1].triggers[0].to`. Usado pelo Importar das contas
 * do OpenCode e dos agentes rotineiros.
 */

export interface ImportParseIssue {
    path: string
    message: string
}

/** `[3].value.key` a partir do caminho do Zod. */
export function formatIssuePath(path: readonly PropertyKey[]): string {
    return path.map((part, index) => (typeof part === "number" ? `[${part}]` : `${index === 0 ? "" : "."}${String(part)}`)).join("")
}

/** Linha e coluna (1-based) de uma posição do texto. */
function lineColumn(text: string, position: number): { line: number; column: number } {
    const before = text.slice(0, position).split("\n")
    return { line: before.length, column: (before.at(-1)?.length ?? 0) + 1 }
}

const DEFAULT_SYNTAX_HINT = "JSON inválido: confira se o texto é o mesmo gerado pelo Exportar ou pelo opencode auth export"

/** Mensagem em pt-BR para o `SyntaxError` do `JSON.parse`, com linha e coluna quando o motor informa. */
export function describeJsonSyntaxError(text: string, error: unknown, fallback: string = DEFAULT_SYNTAX_HINT): string {
    const message = error instanceof Error ? error.message : ""
    const lineMatch = /line (\d+) column (\d+)/i.exec(message)
    if (lineMatch) return `JSON inválido na linha ${lineMatch[1]}, coluna ${lineMatch[2]}`
    const positionMatch = /position (\d+)/i.exec(message)
    if (positionMatch) {
        const { line, column } = lineColumn(text, Number(positionMatch[1]))
        return `JSON inválido na linha ${line}, coluna ${column}`
    }
    if (/end of (JSON )?input|Unterminated/i.test(message)) return "JSON incompleto: o texto termina antes de fechar a lista ou um objeto"
    return fallback
}

export type ParseJsonTextResult = { ok: true; value: unknown } | { ok: false; errors: ImportParseIssue[] }

export const EMPTY_JSON_MESSAGE = "Cole o JSON ou envie um arquivo .json"

/** Texto vazio e erro de sintaxe viram erro sem caminho; o valor lido segue para o schema de quem chamou. */
export function parseJsonText(text: string, syntaxFallback?: string): ParseJsonTextResult {
    if (text.trim() === "") return { ok: false, errors: [{ path: "", message: EMPTY_JSON_MESSAGE }] }
    try {
        return { ok: true, value: JSON.parse(text) }
    } catch (error) {
        return { ok: false, errors: [{ path: "", message: describeJsonSyntaxError(text, error, syntaxFallback) }] }
    }
}
