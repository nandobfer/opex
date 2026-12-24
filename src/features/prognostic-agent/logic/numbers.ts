/** Textos do agente não trazem medidas: valor, unidade e comparação são escritos pelo Opex a partir dos fatos citados. */

/**
 * Partes do texto com dígitos que não são medições: ids de fato, códigos de tarefa, versões, percentis, datas e nomes de código.
 * Só o formato reconhecido escapa: crases não protegem o conteúdo, e "1.234.567" ou "9/10" são medidas.
 */
const NOT_MEASURES = [
    /\bF\d{1,4}\b/g,
    /\b[A-Z][A-Z0-9]*-\d+\b/g,
    /\b(?!\d{1,3}(?:\.\d{3})+\b)v?\d+\.\d+\.\d+[\w.+-]*/gi,
    /\bp\d{2}\b/gi,
    /\b(?:intervalo|confiança) (?:de confiança )?de 95 ?%/gi,
    /\b\d{4}-\d{2}-\d{2}(?:T[\d:.]+Z?)?\b/g,
    /\b(?:0[1-9]|[12]\d|3[01])\/(?:0[1-9]|1[0-2])(?:\/\d{2,4})?\b/g,
    /\b\d{1,2}(?:h\d{2}|:\d{2})\b/g,
    /\b[a-z_]+\d+\w*\b(?!\s*%)/gi,
]

/** Quantidades por extenso que dizem o mesmo que um número. */
const SPELLED = /por cento|\bem cada (?:dois|duas|três|quatro|cinco|dez|cem|mil)\b|\bmaior parte\b|\bquase tod[ao]s\b|\bmetade\b|\bmaioria\b|\bter[çc]os?\b|\bdobr(?:o|ou|aram)\b|\b(?:tripl|quadrupl)(?:o|icou|icaram)\b/gi

export function writtenMeasures(text: string): string[] {
    const clean = NOT_MEASURES.reduce((value, pattern) => value.replace(pattern, " "), text.normalize("NFKC").replace(/[`*]/g, ""))
    const digits = clean.match(/\d+(?:[.,]\d+)*(?:\s*(?:%|ms\b|s\b|mil\b|milhões\b|milhão\b))?/gi) ?? []
    return [...new Set([...digits, ...(clean.match(SPELLED) ?? [])].map((item) => item.trim()))]
}

const RISE = /(não )?\b(?:subi(?:u|ram)|aument(?:o|ou|aram)|cresc(?:eu|eram|imento))\b/gi
const FALL = /(não )?\b(?:ca(?:iu|íram)|diminu(?:iu|íram|ição)|reduz(?:iu|iram)|redução|queda)\b/gi

/** Sentidos de mudança afirmados no texto; a negação não afirma sentido. */
export function writtenDirections(text: string): ("up" | "down")[] {
    const affirmed = (pattern: RegExp) => [...text.matchAll(pattern)].some(([, negated]) => !negated)
    return [...(affirmed(RISE) ? (["up"] as const) : []), ...(affirmed(FALL) ? (["down"] as const) : [])]
}
