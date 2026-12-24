import { posix } from "node:path"
import type { RawGuideItem } from "../schemas"

/**
 * Prova de que a tela citada desenha um X de fechar (módulo PURO). Um X em qualquer lugar do projeto não prova nada: o agente
 * informa o caminho de componentes, da tela até o que desenha o ícone, e cada elo é conferido no código da versão.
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

export function rendersCloseIcon(chain: Chain, files: ReadonlyMap<string, string>): boolean {
    if (SHARED.test(chain[0]!.file) || chain.some((link) => NOT_APP.test(link.file))) return false
    return chain.every((link, index) => {
        const source = files.get(link.file)
        const body = source === undefined ? null : componentSource(source, link.component)
        if (body === null) return false
        const next = chain[index + 1]
        if (next) return new RegExp(String.raw`<${escape(next.component)}(?=[\s/>])`).test(body) && imports(source!, link.file, next.component, next.file)
        return [...body.matchAll(ICON)].some((icon) => CLOSE.test(body.slice(Math.max(0, icon.index - AROUND), icon.index + AROUND)))
    })
}
