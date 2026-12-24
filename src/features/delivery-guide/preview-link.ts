/** Rotas do guia (módulo PURO, cliente e servidor): só caminho interno da prévia vira link. */

const PATH_CHARS = /^\/[A-Za-z0-9\-._~/%=&?#+,:@!]*$/
const UNSAFE_SEGMENTS = new Set(["api", "logout", "signout", "sign-out", "sair"])

/** Caminho interno pronto para abrir, ou `null` (outro domínio, `//`, `..`, `/api` ou parâmetro por preencher). */
export function safePreviewPath(raw: string | null | undefined): string | null {
    const path = raw?.trim()
    if (!path || path.length > 300 || !PATH_CHARS.test(path)) return null
    if (path.includes("//") || /%(2e|2f|5c|00|0a|0d)/i.test(path)) return null
    const segments = pathnameOf(path).split("/").slice(1)
    if (segments.some((segment) => segment === "." || segment === ".." || segment.startsWith(":") || segment.startsWith("_next"))) return null
    if (segments.some((segment) => UNSAFE_SEGMENTS.has(segment.toLowerCase()))) return null
    return path
}

/** Caminho sem consulta nem âncora. */
export function pathnameOf(path: string): string {
    const clean = path.split(/[?#]/)[0]!
    return clean.length > 1 ? clean.replace(/\/+$/, "") : clean
}

/**
 * Rota de um arquivo de página do Next.js (App ou Pages Router): `null` quando o arquivo não é página e
 * `dynamic` quando a rota tem parâmetro (o valor não pode ser confirmado).
 */
export function nextPageRoute(file: string): { path: string; dynamic: boolean } | null {
    const app = /(?:^|\/)app\/(?:(.*)\/)?page\.(?:tsx|ts|jsx|js|mdx)$/.exec(file)
    const pages = app ? null : /(?:^|\/)pages\/(.*)\.(?:tsx|ts|jsx|js|mdx)$/.exec(file)
    if (!app && !pages) return null
    const raw = (app ? (app[1] ?? "") : pages![1]!).split("/").filter(Boolean)
    if (pages && raw.at(-1) === "index") raw.pop()
    const segments = raw.filter((segment) => !(segment.startsWith("(") && segment.endsWith(")")) && !segment.startsWith("@"))
    return { path: `/${segments.join("/")}`, dynamic: segments.some((segment) => segment.includes("[") || segment.startsWith("(")) }
}

/** Endereço final na prévia: exige http(s) e a mesma origem dela. */
export function previewLink(previewUrl: string | null | undefined, path: string | null | undefined): string | null {
    const safe = safePreviewPath(path)
    if (!previewUrl || !safe) return null
    try {
        const base = new URL(previewUrl)
        if (base.protocol !== "http:" && base.protocol !== "https:") return null
        const target = new URL(safe, base.origin)
        return target.origin === base.origin ? target.toString() : null
    } catch {
        return null
    }
}
