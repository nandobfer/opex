/**
 * Leitor dos índices escritos em Markdown (módulo puro): tabelas com apelido (`P05`, `A01`) e coluna de dependências na
 * descrição da raiz, e "Depende de:" / "Épico …" na descrição das filhas. Só lê: quem decide é a revisão da conversão.
 */

export interface TextRef {
    /** Código da tarefa (`DND-124`), em maiúsculas. */
    code: string | null
    /** Id da tarefa, quando veio de um link do Opex. */
    taskId: string | null
    issue: { repo: string; number: number } | null
}

export interface IndexDependencies {
    refs: TextRef[]
    aliases: string[]
    /** Trechos que não viraram referência (ex.: "VTT e diário"): pedem ligação manual. */
    unresolved: string[]
}

export interface IndexEntry {
    alias: string | null
    /** Referências que identificam a tarefa da linha. */
    refs: TextRef[]
    title: string
    dependencies: IndexDependencies
}

const ALIAS = /^[A-Z]{1,3}\d{1,3}$/
const ALIAS_IN_TEXT = /(?<![\w-])([A-Z]{1,3})(\d{1,3})(?![\w-])/g
const ALIAS_RANGE = /(?<![\w-])([A-Z]{1,3})(\d{1,3})\s*(?:a|até|ao|–|—|\.\.\.?)\s*([A-Z]{1,3})(\d{1,3})(?![\w-])/g
const TASK_LINK = /\/tarefas\/([a-f0-9]{24}|[a-z][a-z0-9]{0,9}-\d+)(?![\w-])/i
const ISSUE_LINK = /github\.com\/([\w.-]+\/[\w.-]+)\/issues\/(\d+)/i
const CODE = /(?<![\w/-])([A-Z][A-Z0-9]{1,9}-\d+)(?![\w-])/
const MARKDOWN_LINK = /\[((?:[^[\]]|\[[^\]]*\])*)\]\(([^)\s]+)\)/g
const NOTHING = /^(?:[-–—\s]*|livre|nada|nenhuma?|sem depend[eê]ncias?|n\/a)$/i
const NOTHING_PREFIX = /^\s*(?:nada|nenhuma?|livre|sem depend[eê]ncias?)\b/i

const emptyRef = (): TextRef => ({ code: null, taskId: null, issue: null })

const refId = (ref: TextRef) => (ref.issue ? `i:${ref.issue.repo}#${ref.issue.number}` : ref.taskId ? `t:${ref.taskId}` : `c:${ref.code}`)

function uniqueRefs(refs: readonly TextRef[]): TextRef[] {
    return [...new Map(refs.map((ref) => [refId(ref), ref])).values()]
}

/** Referências de um texto, na ordem, e o que sobra depois de tirá-las. */
export function extractRefs(text: string, defaultRepo: string | null): { refs: TextRef[]; rest: string; positions: number[] } {
    const found: { at: number; ref: TextRef }[] = []
    let rest = text.replace(MARKDOWN_LINK, (whole, label: string, url: string, at: number) => {
        const ref = emptyRef()
        const task = TASK_LINK.exec(url)
        const issue = ISSUE_LINK.exec(url)
        if (task) {
            if (/^[a-f0-9]{24}$/i.test(task[1]!)) ref.taskId = task[1]!.toLowerCase()
            else ref.code = task[1]!.toUpperCase()
            ref.code ??= CODE.exec(label)?.[1] ?? null
        } else if (issue) ref.issue = { repo: issue[1]!.toLowerCase(), number: Number(issue[2]) }
        else return " ".repeat(whole.length)
        found.push({ at, ref })
        return " ".repeat(whole.length)
    })
    const take = (pattern: RegExp, build: (match: RegExpExecArray) => TextRef | null) => {
        rest = rest.replace(new RegExp(pattern.source, `${pattern.flags.replace("g", "")}g`), (whole: string, ...args: unknown[]) => {
            const at = args.find((item): item is number => typeof item === "number")!
            const ref = build([whole, ...args] as unknown as RegExpExecArray)
            if (!ref) return whole
            found.push({ at, ref })
            return " ".repeat(whole.length)
        })
    }
    take(/https?:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/(\d+)/i, (match) => ({ ...emptyRef(), issue: { repo: match[1]!.toLowerCase(), number: Number(match[2]) } }))
    take(/https?:\/\/[^\s)]*\/tarefas\/([a-f0-9]{24})/i, (match) => ({ ...emptyRef(), taskId: match[1]!.toLowerCase() }))
    take(/(?<![\w/.-])([\w.-]+\/[\w.-]+)#(\d+)(?!\w)/, (match) => ({ ...emptyRef(), issue: { repo: match[1]!.toLowerCase(), number: Number(match[2]) } }))
    take(/(?<![\w/])#(\d+)(?!\w)/, (match) => (defaultRepo ? { ...emptyRef(), issue: { repo: defaultRepo.toLowerCase(), number: Number(match[1]) } } : null))
    take(CODE, (match) => ({ ...emptyRef(), code: match[1]!.toUpperCase() }))
    found.sort((a, b) => a.at - b.at)
    return { refs: found.map((item) => item.ref), rest, positions: found.map((item) => item.at) }
}

const pad = (prefix: string, value: number, width: number) => `${prefix}${String(value).padStart(width, "0")}`

/** Apelidos de um texto, com intervalos (`P01 a P23`). */
export function extractAliases(text: string): { aliases: string[]; rest: string } {
    const aliases: string[] = []
    let rest = text.replace(ALIAS_RANGE, (whole, from: string, start: string, to: string, end: string) => {
        if (from !== to || Number(end) < Number(start) || Number(end) - Number(start) > 200) return whole
        for (let value = Number(start); value <= Number(end); value++) aliases.push(pad(from, value, start.length))
        return " "
    })
    rest = rest.replace(ALIAS_IN_TEXT, (_, prefix: string, number: string) => {
        aliases.push(`${prefix}${number}`)
        return " "
    })
    return { aliases: [...new Set(aliases)], rest }
}

const leftover = (text: string) =>
    text
        .replace(/[*_`()[\]·,;.→]/g, " ")
        .replace(/(?<!\S)(?:e|a|o|ou|com|da|de|do)(?!\S)/gi, " ")
        .replace(/\s+/g, " ")
        .trim()

/** Célula ou frase de dependências → referências, apelidos e o que não deu para interpretar. */
export function parseDependencies(text: string, defaultRepo: string | null): IndexDependencies {
    if (NOTHING.test(text.trim())) return { refs: [], aliases: [], unresolved: [] }
    const { refs, rest } = extractRefs(text, defaultRepo)
    const { aliases, rest: words } = extractAliases(rest)
    const unread = leftover(words)
    // Frases que acompanham uma referência ("Campanhas já entregues", "incorporada na main") não são outra dependência.
    const unresolved = !refs.length && !aliases.length && unread.length >= 3 ? [text.replace(/\s+/g, " ").trim()] : []
    return { refs: uniqueRefs(refs), aliases, unresolved }
}

const splitRow = (line: string) =>
    line
        .trim()
        .replace(/^\||\|$/g, "")
        .split(/(?<!\\)\|/)
        .map((cell) => cell.replace(/\\\|/g, "|").trim())

const isSeparator = (line: string) => /^\s*\|?[\s:|-]*-{3,}[\s:|-]*$/.test(line) && line.includes("|")
const DEPENDS_HEADER = /depend|pr[eé][\s-]?requisito|bloquead/i
const plain = (text: string) =>
    text
        .replace(MARKDOWN_LINK, "$1")
        .replace(/[*_`]/g, "")
        .replace(/\s+/g, " ")
        .trim()

/** Linhas das tabelas do índice que apontam para uma tarefa ou issue. */
export function parseIndexTables(markdown: string, defaultRepo: string | null): IndexEntry[] {
    const lines = markdown.split(/\r?\n/)
    const entries: IndexEntry[] = []
    for (let index = 1; index < lines.length; index++) {
        if (!isSeparator(lines[index]!) || !lines[index - 1]!.includes("|")) continue
        const header = splitRow(lines[index - 1]!)
        const dependsAt = header.findIndex((cell) => DEPENDS_HEADER.test(cell))
        for (index++; index < lines.length && lines[index]!.trim().includes("|"); index++) {
            const cells = splitRow(lines[index]!)
            const own = cells.filter((_, cell) => cell !== dependsAt)
            const alias = own.map(plain).find((cell) => ALIAS.test(cell)) ?? null
            const refs = uniqueRefs(own.flatMap((cell) => extractRefs(cell, defaultRepo).refs))
            if (!refs.length) continue
            const title = own.map((cell) => plain(extractTitle(cell))).filter((cell) => cell && !ALIAS.test(cell) && !CODE.test(cell)).sort((a, b) => b.length - a.length)[0] ?? ""
            entries.push({ alias, refs, title, dependencies: dependsAt >= 0 ? parseDependencies(cells[dependsAt] ?? "", defaultRepo) : { refs: [], aliases: [], unresolved: [] } })
        }
    }
    return entries
}

/** Texto de uma célula sem os números de issue soltos (`· #396`). */
const extractTitle = (cell: string) => cell.replace(/·?\s*(?<![\w/])#\d+/g, "")

/** "Depende de: …" no texto de uma filha (até o fim da frase). `null` quando o texto não fala de dependência. */
export function parseDependsOn(markdown: string, defaultRepo: string | null): IndexDependencies | null {
    const match = /\bdepende\s+(?:de|da|do|das|dos)\b\s*:?\s*([^\n]+)/i.exec(markdown)
    if (!match) return null
    if (NOTHING_PREFIX.test(match[1]!)) return { refs: [], aliases: [], unresolved: [] }
    const sentence = match[1]!.split(/\.(?=\s|\*|$)|;|\*\*|\bdesbloqueia\b/i)[0]!
    return parseDependencies(sentence, defaultRepo)
}

export interface RootIdentity {
    taskId: string
    code: string
    issue: { repo: string; number: number } | null
}

export function refMatches(ref: TextRef, target: RootIdentity): boolean {
    if (ref.taskId) return ref.taskId === target.taskId.toLowerCase()
    if (ref.issue) return Boolean(target.issue && ref.issue.repo === target.issue.repo.toLowerCase() && ref.issue.number === target.issue.number)
    return Boolean(ref.code && ref.code === target.code.toUpperCase())
}

/** O texto da filha declara este épico? (a primeira referência logo depois de "Épico", na mesma linha). */
export function declaresEpic(markdown: string, defaultRepo: string | null, root: RootIdentity): boolean {
    for (const line of markdown.split(/\r?\n/)) {
        const { refs, positions } = extractRefs(line, defaultRepo)
        if (!refs.length) continue
        for (const match of line.matchAll(/(?<![\p{L}\p{N}])[ée]pico(?![\p{L}\p{N}])/giu)) {
            // "Épico" dentro do rótulo do link conta como a referência do próprio link.
            const next = positions.findIndex((at, index) => at >= match.index! || (at < match.index! && linkEnd(line, at) > match.index! && index >= 0))
            const at = next >= 0 ? positions[next]! : -1
            if (next >= 0 && at - match.index! <= 80 && refMatches(refs[next]!, root)) return true
        }
    }
    return false
}

/** Fim do link Markdown que começa em `at` (ou o próprio `at`). */
function linkEnd(line: string, at: number): number {
    for (const match of line.matchAll(MARKDOWN_LINK)) if (match.index === at) return at + match[0].length
    return at
}

/** Todas as referências do texto (menções soltas), sem repetir. */
export const mentionedRefs = (markdown: string, defaultRepo: string | null): TextRef[] => uniqueRefs(extractRefs(markdown, defaultRepo).refs)
