/**
 * Casamento de caminhos com padrões glob simples (`*`, `**` e `?`), sem dependência nova. Usado nos
 * caminhos que "sempre exigem o dono" e nas exclusões do diff. Módulo puro.
 */

const cache = new Map<string, RegExp>()

function toRegExp(pattern: string): RegExp {
    const cached = cache.get(pattern)
    if (cached) return cached
    let source = ""
    for (let index = 0; index < pattern.length; index++) {
        const char = pattern[index]!
        if (char === "*") {
            if (pattern[index + 1] === "*") {
                // `**/` casa zero ou mais pastas; `**` no fim casa qualquer coisa.
                const slash = pattern[index + 2] === "/"
                source += slash ? "(?:.*/)?" : ".*"
                index += slash ? 2 : 1
            } else source += "[^/]*"
        } else if (char === "?") source += "[^/]"
        else source += char.replace(/[.+^${}()|[\]\\]/g, "\\$&")
    }
    const regexp = new RegExp(`^${source}$`)
    cache.set(pattern, regexp)
    return regexp
}

const normalize = (path: string) => path.trim().replace(/^\.\//, "").replace(/^\/+/, "")

/** O caminho casa o padrão? Padrão sem barra (`*.lock`) vale em qualquer pasta; pasta (`src/lib/`) casa tudo dentro. */
export function matchesGlob(path: string, pattern: string): boolean {
    const target = normalize(path)
    let glob = normalize(pattern)
    if (!glob) return false
    if (glob.endsWith("/")) glob += "**"
    if (!glob.includes("/")) glob = `**/${glob}`
    return toRegExp(glob).test(target)
}

/** O primeiro padrão que casa o caminho (ou `null`). */
export function firstMatchingGlob(path: string, patterns: readonly string[]): string | null {
    return patterns.find((pattern) => matchesGlob(path, pattern)) ?? null
}
