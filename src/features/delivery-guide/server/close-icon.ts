import { posix } from "node:path"
import type { RawGuideItem } from "../schemas"

/**
 * Prova de que a tela citada desenha um X de fechar (módulo PURO). Um X em qualquer lugar do projeto não prova nada: o agente
 * informa o caminho de componentes, da tela até o que desenha o ícone, e cada elo é conferido no código da versão. E o texto
 * precisa dizer de qual parte é o X, pelo título que a pessoa vê: sem isso, o X do painel validaria "o X da linha".
 */

type Chain = NonNullable<RawGuideItem["closeIcon"]>

const ICON = /<(?:X|XIcon|XMark|XMarkIcon|IconX|CloseIcon)(?=[\s/>])|&times;|×/g
const CLOSE = /[Cc]lose|[Ff]echar/
/** O nome fica no botão em volta do ícone; um `onClose` longe dali é de outro controle. */
const AROUND = 250

/** Biblioteca de componentes não é tela: o primeiro elo precisa dizer quem a usa. */
const SHARED = /(?:^|\/)ui\//
const NOT_APP = /(?:^|\/)__tests__\/|\.(?:test|spec)\.[^/]+$|\.mdx?$/

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
const withoutExtension = (file: string) => file.replace(/\.[^./]+$/, "").replace(/\/index$/, "")

/** Só o trecho do componente: outro componente do mesmo arquivo pode ter um X que não aparece nesta parte da tela. */
function componentSource(source: string, component: string): string | null {
    const lines = source.replace(/\/\*[\s\S]*?\*\//g, "").split("\n")
    const start = lines.findIndex((line) => new RegExp(String.raw`^(?:export )?(?:default )?(?:async )?(?:function|const|class) ${escape(component)}(?![\w$])`).test(line))
    if (start < 0) return null
    const length = lines.slice(start + 1).findIndex((line) => /^(?:export|function|async function|const|let|class|interface|type|enum) /.test(line))
    return lines.slice(start, length < 0 ? undefined : start + 1 + length).join("\n")
}

function imports(source: string, from: string, component: string, target: string): boolean {
    if (from === target) return true
    return [...source.matchAll(/^import\s+([^"';]+?)\s+from\s+["']([^"']+)["']/gm)].some(([, names, specifier]) => {
        if (!new RegExp(String.raw`(?<![\w$])${escape(component)}(?![\w$])`).test(names!)) return false
        const path = withoutExtension(target)
        if (specifier!.startsWith(".")) return withoutExtension(posix.join(posix.dirname(from), specifier!)) === path
        return `/${path}`.endsWith(`/${specifier!.replace(/^[@~]\//, "")}`)
    })
}

/** Toda menção ao X de fechar; "eixo X" também conta, e na dúvida o X fica sem prova. */
const MENTION = /(?<![\p{L}\p{N}])[X×](?![\p{L}\p{N}])|(?<=(?:botão|ícone) ["'“‘«]?)(?:de |para )?[Ff]echar/gu
/** Forma única aceita depois da menção: "X (no canto superior direito) da folha “Mais ações”", sem outro lugar em seguida. */
const OWNER = /^["'”’»]?(?: no (?:topo|alto|canto(?: superior| inferior)?(?: direito| esquerdo)?)| à (?:direita|esquerda))? (?:d[aeo]|n[ao]|em) (?:(?:painel|folha|janela|diálogo|modal|gaveta|tela|menu|aviso) )?["“‘«]([^"“”‘’«»\n]{2,})["”’»](?!,? (?:d[aeo]s?|n[ao]s?|em|ao|à|junto|perto|dentro)(?!\p{L}))/u

/** Títulos das partes a que o texto atribui o X; `null` = alguma menção não diz de qual parte ele é. */
function ownerTitles(text: string): string[] | null {
    const owners = [...text.matchAll(MENTION)].map((mention) => OWNER.exec(text.slice(mention.index + mention[0].length))?.[1]?.trim())
    return owners.length && owners.every((owner) => owner !== undefined) ? (owners as string[]) : null
}

/** Parte do título que só existe em execução, como o número em `Fork ${fork.number}`. */
const SLOT = "\0"
/** Conteúdo de uma expressão entre chaves, com até dois níveis dentro dela. */
const INNER = String.raw`(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*`

/** Textos que a expressão pode valer: ela toda ou os lados de um `? :`, `||` ou `??`. Os de uma comparação não contam. */
function literals(expression: string): string[] {
    return [...expression.matchAll(/(?<=(?:^|[?:|])\s*)(?:"([^"\n]*)"|'([^'\n]*)'|`([^`]*)`)/g)]
        .map((match) => match[1] ?? match[2] ?? match[3]!.replace(new RegExp(String.raw`\$\{${INNER}\}`, "g"), SLOT))
}

/** O título citado é o escrito no código, com a parte variável preenchida ou só com a parte fixa. */
function matchesTitle(title: string, written: string): boolean {
    const fixed = written.replace(/\s+/g, " ").trim().split(SLOT)
    if (fixed.length === 1) return fixed[0] === title
    // Sem palavra fixa que identifique a parte (`${nome}`, `${a} de ${b}`), qualquer título serviria.
    const names = (text: string) => /\p{Lu}|\p{L}{3}/u.test(text)
    if (!names(fixed.join(SLOT))) return false
    return new RegExp(`^${fixed.map(escape).join(".*")}$`, "u").test(title) || fixed.some((part) => names(part) && part.replace(/^[\s\p{P}]+|[\s\p{P}]+$/gu, "") === title)
}

/** Textos possíveis de um cabeçalho, com as expressões no lugar da parte variável. */
function headingTexts(text: string): string[] {
    const expressions = [...text.matchAll(new RegExp(String.raw`\{(${INNER})\}`, "g"))]
    const written = text.replace(new RegExp(String.raw`\{${INNER}\}`, "g"), SLOT)
    return written.trim() === SLOT ? literals(expressions[0]![1]!) : [written]
}

/** O título é o da parte que tem o X: passado a ela por quem a usa, ou escrito num cabeçalho dentro dela. */
function isTitled(title: string, chain: Chain, bodies: readonly string[]): boolean {
    // Os componentes compartilhados do fim só desenham o X; a parte da tela é o último componente antes deles.
    const part = chain.findLastIndex((link) => !SHARED.test(link.file))
    const prop = (index: number) =>
        index > 0 &&
        index < chain.length &&
        [...bodies[index - 1]!.matchAll(new RegExp(String.raw`<${escape(chain[index]!.component)}\s[^<]*?(?<=\s)title=(?:"([^"]*)"|'([^']*)'|\{(${INNER})\})`, "g"))]
            .flatMap((match) => (match[3] === undefined ? [match[1] ?? match[2]!] : literals(match[3])))
            .some((written) => matchesTitle(title, written))
    if (prop(part) || prop(part + 1)) return true
    const inner = chain[part + 1]
    const regions = inner ? [...bodies[part]!.matchAll(new RegExp(String.raw`<${escape(inner.component)}(?=[\s>])[\s\S]*?</${escape(inner.component)}>`, "g"))].map(([region]) => region) : [bodies[part]!]
    const word = new RegExp(String.raw`(?<![\p{L}\p{N}])${escape(title)}(?![\p{L}\p{N}])`, "u")
    return regions.some((region) =>
        [...region.matchAll(/<(\w*Title|h[1-6])(?=[\s>])[\s\S]*?<\/\1>/g)].some(([heading]) => {
            const text = heading.replace(/<[^>]*>/g, " ")
            return word.test(text) || headingTexts(text).some((written) => matchesTitle(title, written))
        }),
    )
}

/** `text` são as instruções do item (onde encontrar, pré-requisitos e passos). */
export function provesCloseIcon(text: string, chain: Chain, files: ReadonlyMap<string, string>): boolean {
    if (SHARED.test(chain[0]!.file) || chain.some((link) => NOT_APP.test(link.file))) return false
    const titles = ownerTitles(text)
    if (!titles) return false
    const bodies = chain.map((link) => componentSource(files.get(link.file) ?? "", link.component) ?? "")
    return titles.every((title) => isTitled(title, chain, bodies)) && drawsCloseIcon(chain, files)
}

function drawsCloseIcon(chain: Chain, files: ReadonlyMap<string, string>): boolean {
    return chain.every((link, index) => {
        const source = files.get(link.file)
        const body = source === undefined ? null : componentSource(source, link.component)
        if (body === null) return false
        const next = chain[index + 1]
        if (next) return new RegExp(String.raw`<${escape(next.component)}(?=[\s/>])`).test(body) && imports(source!, link.file, next.component, next.file)
        return [...body.matchAll(ICON)].some((icon) => CLOSE.test(body.slice(Math.max(0, icon.index - AROUND), icon.index + AROUND)))
    })
}
