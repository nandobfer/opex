import { DAY_MS, HOUR_MS } from "../constants"
import type { FactDto } from "../types"

/** Confere se os números escritos pelo agente existem nos fatos citados. */

interface WrittenNumber {
    raw: string
    value: number
    decimals: number
}

/** Partes do texto com dígitos que não são medições: ids de fato, códigos de tarefa, versões, percentis e datas. */
const NOT_MEASURES = [
    /`[^`]*`/g,
    /\bF\d{1,4}\b/g,
    /\b[A-Z][A-Z0-9]*-\d+\b/g,
    /\bv?\d+\.\d+\.\d+[\w.+-]*/gi,
    /\bp\d{2}\b/gi,
    /\b(?:intervalo|confiança) (?:de confiança )?de 95 ?%/gi,
    /\b\d{4}-\d{2}-\d{2}(?:T[\d:.]+Z?)?\b/g,
    /\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g,
    /\b\d{1,2}(?:h\d{2}|:\d{2})\b/g,
    /\b[a-z_]+[\d]+[\w]*\b/gi,
]

export function writtenNumbers(text: string): WrittenNumber[] {
    const clean = NOT_MEASURES.reduce((value, pattern) => value.replace(pattern, " "), text)
    return [...clean.matchAll(/\d+(?:\.\d{3})*(?:,\d+)?(?:\.\d+)?(\s*(?:mil|milhões|milhão)\b)?/gi)].flatMap(([raw, scale]) => {
        const digits = raw.replace(/\s*(?:mil|milhões|milhão)$/i, "").trim()
        // "1.234,5" e "1.234" são pt-BR; "12.5" é decimal com ponto.
        const plain = /^\d{1,3}(?:\.\d{3})+(?:,\d+)?$/.test(digits) || digits.includes(",") ? digits.replace(/\./g, "").replace(",", ".") : digits
        const value = Number(plain)
        if (!Number.isFinite(value)) return []
        const factor = !scale ? 1 : /mil$/i.test(scale.trim()) ? 1_000 : 1_000_000
        const decimals = plain.split(".")[1]?.length ?? 0
        return [{ raw: raw.trim(), value: value * factor, decimals: decimals - Math.log10(factor) }]
    })
}

/** Valores que um fato autoriza a escrever, nas unidades em que costumam aparecer. */
function allowedValues(fact: FactDto): number[] {
    const { value, unit, denominator, reference } = fact
    const inUnits = (item: number) => (unit === "fração" ? [item * 100, (1 - item) * 100] : unit === "ms" ? [item, item / 1_000, item / 60_000] : [item])
    const values = [...inUnits(value)]
    if (denominator !== null) values.push(denominator, ...(unit === "fração" ? [value * denominator, (1 - value) * denominator] : []))
    if (reference) {
        if (reference.denominator !== null) values.push(reference.denominator, ...(unit === "fração" && reference.value !== null ? [reference.value * reference.denominator] : []))
        if (reference.value !== null) {
            values.push(...inUnits(reference.value))
            const difference = Math.abs(value - reference.value)
            values.push(unit === "fração" ? difference * 100 : difference, ...(unit === "ms" ? [difference / 1_000] : []))
            if (reference.value > 0) values.push(Math.abs(value / reference.value - 1) * 100, value / reference.value)
        }
    }
    if (fact.coverage.ratio !== null) values.push(fact.coverage.ratio * 100)
    if (fact.sampling !== null) values.push(fact.sampling * 100)
    const length = Date.parse(fact.window.to) - Date.parse(fact.window.from)
    values.push(length / DAY_MS, length / HOUR_MS)
    return values
}

/** Números do texto que nenhum dos fatos sustenta, considerando o arredondamento usado. */
export function unsupportedNumbers(text: string, facts: readonly FactDto[]): string[] {
    const allowed = facts.flatMap(allowedValues)
    const matches = ({ value, decimals }: WrittenNumber) => {
        const tolerance = 0.5 * 10 ** -decimals + 1e-9
        return allowed.some((item) => Math.abs(item - value) <= tolerance)
    }
    return [...new Set(writtenNumbers(text).filter((item) => !matches(item)).map(({ raw }) => raw))]
}
