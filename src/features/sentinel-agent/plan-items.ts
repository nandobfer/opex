import { normalizeForHash, textHash } from "./text-hash"

/**
 * Itens do plano (OPE-232): o redator devolve o trecho LITERAL de cada item; o código confere que ele existe
 * na versão do plano (com tolerância a espaços), calcula os offsets (link "Ver no plano"), a seção e o hash
 * (reaproveitamento de respostas entre versões). Módulo puro.
 */

export interface LocatedExcerpt {
    start: number
    end: number
    excerpt: string
    heading: string | null
    hash: string
}

/** Texto sem espaços repetidos e o índice de cada caractere no original. */
function collapse(text: string): { value: string; map: number[] } {
    let value = ""
    const map: number[] = []
    let lastSpace = false
    for (let index = 0; index < text.length; index++) {
        const char = text[index]!
        if (/\s/.test(char)) {
            if (lastSpace || value.length === 0) continue
            value += " "
            map.push(index)
            lastSpace = true
            continue
        }
        value += char
        map.push(index)
        lastSpace = false
    }
    return { value: value.trimEnd(), map }
}

/** Marcadores de Markdown que o redator costuma tirar do trecho (lista, ênfase, código inline). */
const stripMarkers = (text: string) => text.replace(/^[\s>*+-]*(\d+[.)]\s*)?/, "").replace(/[*_`]/g, "")

/** Título (`#`) mais próximo antes do offset. */
export function headingBefore(plan: string, offset: number): string | null {
    const before = plan.slice(0, offset)
    const lines = before.split("\n")
    for (let index = lines.length - 1; index >= 0; index--) {
        const match = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(lines[index]!)
        if (match) return match[1]!.replace(/[*_`]/g, "").trim()
    }
    return null
}

/** Hash do item: o trecho normalizado (mudança só de espaço ou caixa não conta). */
export const itemHash = (excerpt: string) => textHash(normalizeForHash(stripMarkers(excerpt)))

/** Localiza o trecho literal no plano; `null` quando ele não existe (o item é descartado). */
export function locateExcerpt(plan: string, rawExcerpt: string): LocatedExcerpt | null {
    const excerpt = rawExcerpt.trim()
    if (excerpt.length < 3) return null
    const haystack = collapse(plan)
    for (const candidate of [excerpt, stripMarkers(excerpt)]) {
        const needle = collapse(candidate).value
        if (!needle) continue
        let position = haystack.value.indexOf(needle)
        if (position === -1) position = haystack.value.toLowerCase().indexOf(needle.toLowerCase())
        if (position === -1) continue
        const start = haystack.map[position]!
        const end = haystack.map[position + needle.length - 1]! + 1
        const literal = plan.slice(start, end)
        return { start, end, excerpt: literal, heading: headingBefore(plan, start), hash: itemHash(literal) }
    }
    return null
}

/** Caminhos de arquivo citados no trecho (código inline ou tokens com `/` e extensão). */
export function pathsIn(text: string): string[] {
    const found = new Set<string>()
    for (const match of text.matchAll(/`([^`\s]+)`/g)) {
        const value = match[1]!
        if (/[/.]/.test(value) && /[A-Za-z]/.test(value) && !/^https?:/.test(value)) found.add(value.replace(/[),.;:]+$/, ""))
    }
    for (const match of text.matchAll(/(?:^|[\s(])((?:[\w.@-]+\/)+[\w.@\[\]-]+)/g)) found.add(match[1]!.replace(/[),.;:]+$/, ""))
    return [...found]
}
