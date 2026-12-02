import type { ZodType } from "zod"

/**
 * Leitura do JSON das respostas dos modelos de IA (OPE-239). Módulo puro.
 *
 * Varre o texto procurando objetos `{…}` com chaves balanceadas. Dentro de um candidato, as strings JSON e os
 * escapes são respeitados: chaves e crases dentro de strings não contam. Por isso o mesmo algoritmo lê o JSON
 * puro, dentro de cerca ```json (de 3 ou 4 crases), com texto antes ou depois, e com cercas de código citadas
 * dentro das strings (o caso que quebrava o split por ```).
 *
 * Nunca faça split por cerca nem conte chaves sem respeitar strings num extrator novo: use este módulo.
 */

/** `first`: primeiro objeto de nível superior; `last`: último (bloco final da resposta). */
export type ModelJsonOrder = "first" | "last"

export interface ModelJsonOptions {
    from?: ModelJsonOrder
}

export type ModelJsonReason = "no-json" | "invalid-json" | "schema"

/** Diagnóstico da leitura: só contagens e `caminho:código` do Zod, nunca o texto da resposta nem valores. */
export interface ModelJsonProblem {
    reason: ModelJsonReason
    /** Objetos JSON lidos (válidos no `JSON.parse`). */
    candidates: number
    /** Trechos `{…}` que não fecharam ou não passaram no `JSON.parse`. */
    invalid: number
    issues: string[]
}

export type ModelJsonResult<T> = { ok: true; data: T } | { ok: false; problem: ModelJsonProblem }

export const MODEL_JSON_PROBLEM_LABELS: Record<ModelJsonReason, string> = {
    "no-json": "resposta sem JSON",
    "invalid-json": "JSON inválido",
    schema: "JSON fora do formato esperado",
}

const ISSUES_MAX = 10

interface JsonCandidate {
    raw: string
    value: unknown
    /** Dentro de um trecho `{…}` inválido (ex.: item de um JSON truncado): não conta como "JSON lido" no diagnóstico. */
    nested: boolean
}

/** Índice do `}` que fecha o objeto aberto em `start`, respeitando strings e escapes; `-1` se não fechar. */
function closingBrace(text: string, start: number): number {
    let depth = 0
    let inString = false
    let escape = false
    for (let index = start; index < text.length; index += 1) {
        const char = text[index]
        if (inString) {
            if (escape) escape = false
            else if (char === "\\") escape = true
            else if (char === '"') inString = false
            continue
        }
        if (char === '"') inString = true
        else if (char === "{") depth += 1
        else if (char === "}") {
            depth -= 1
            if (depth === 0) return index
        }
    }
    return -1
}

/** Objetos JSON de nível superior do texto, na ordem em que aparecem, e a contagem dos trechos inválidos. */
function jsonObjectCandidates(text: string): { objects: JsonCandidate[]; invalid: number } {
    const objects: JsonCandidate[] = []
    let invalid = 0
    /** Fim do trecho inválido mais longo já visto (o que não fecha vai até o fim do texto). */
    let invalidUntil = -1
    let start = text.indexOf("{")
    while (start !== -1) {
        const end = closingBrace(text, start)
        if (end !== -1) {
            const raw = text.slice(start, end + 1)
            try {
                objects.push({ raw, value: JSON.parse(raw), nested: start < invalidUntil })
                start = text.indexOf("{", end + 1)
                continue
            } catch {
                // não é JSON: tenta a partir do `{` seguinte
            }
        }
        invalid += 1
        invalidUntil = Math.max(invalidUntil, end === -1 ? text.length : end)
        start = text.indexOf("{", start + 1)
    }
    return { objects, invalid }
}

const ordered = (objects: JsonCandidate[], from: ModelJsonOrder) => (from === "last" ? [...objects].reverse() : objects)

/** Primeiro (ou último) objeto JSON do texto, já interpretado; `null` sem nenhum. */
export function extractModelJson(text: string, options: ModelJsonOptions = {}): unknown {
    return ordered(jsonObjectCandidates(text).objects, options.from ?? "first")[0]?.value ?? null
}

/** Trecho cru do primeiro (ou último) objeto JSON válido do texto; `null` sem nenhum. */
export function extractModelJsonText(text: string, options: ModelJsonOptions = {}): string | null {
    return ordered(jsonObjectCandidates(text).objects, options.from ?? "first")[0]?.raw ?? null
}

/** Primeiro candidato (na ordem pedida) que valida no schema; sem nenhum, o motivo. */
export function parseModelJson<T>(text: string, schema: ZodType<T>, options: ModelJsonOptions = {}): ModelJsonResult<T> {
    const { objects, invalid } = jsonObjectCandidates(text)
    let issues: string[] | null = null
    for (const candidate of ordered(objects, options.from ?? "first")) {
        const parsed = schema.safeParse(candidate.value)
        if (parsed.success) return { ok: true, data: parsed.data }
        issues ??= parsed.error.issues.slice(0, ISSUES_MAX).map((issue) => `${issue.path.map(String).join(".") || "(raiz)"}:${issue.code}`)
    }
    const reason: ModelJsonReason = objects.some((candidate) => !candidate.nested) ? "schema" : invalid ? "invalid-json" : "no-json"
    return { ok: false, problem: { reason, candidates: objects.length, invalid, issues: issues ?? [] } }
}

/** Texto curto do diagnóstico para mensagens e logs (sem nada da resposta). */
export const modelJsonProblemLabel = (problem: ModelJsonProblem) => MODEL_JSON_PROBLEM_LABELS[problem.reason]
