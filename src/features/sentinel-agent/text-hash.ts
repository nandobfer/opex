/** Hash curto e estável de texto (FNV-1a de 2×32 bits, hex), sem `crypto`: serve na tela e no servidor. */
export function textHash(text: string): string {
    let a = 0x811c9dc5
    let b = 0x01000193 ^ 0x5bd1e995
    for (let index = 0; index < text.length; index++) {
        const code = text.charCodeAt(index)
        a = Math.imul(a ^ code, 0x01000193) >>> 0
        b = Math.imul(b ^ code, 0x5bd1e995) >>> 0
        b = (b ^ (b >>> 15)) >>> 0
    }
    return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0")
}

/** Texto comparável: sem espaços repetidos, sem espaços nas pontas das linhas e sem caixa. */
export function normalizeForHash(text: string): string {
    return text
        .split("\n")
        .map((line) => line.trim().replace(/\s+/g, " "))
        .filter(Boolean)
        .join("\n")
        .toLowerCase()
}
