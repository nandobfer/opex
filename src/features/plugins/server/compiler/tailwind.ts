import { readFile } from "node:fs/promises"
import path from "node:path"
import type { PluginSourceFile } from "../../manifest"
import { compilerUnavailable } from "./unavailable"

/**
 * CSS dos plugins (OPE-172). O Tailwind 4 do app gera as classes no build: uma classe que só existe
 * no plugin ficaria sem estilo. Aqui o compilador do próprio Tailwind gera, no servidor e uma vez
 * por versão, só as utilidades usadas nas fontes do plugin, com o tema do app (`plugin-sdk/theme.css`,
 * o mesmo importado pelo `globals.css`). Sem preflight: o app já tem.
 */

const THEME_FILE = "plugin-sdk/theme.css"
const SOURCE_EXTENSIONS = /\.(tsx|ts|jsx|js)$/

type Compiler = { build(candidates: string[]): string }
type CompileInputs = { compile: (css: string, options: { base: string; loadStylesheet: (id: string, base: string) => Promise<{ path: string; base: string; content: string }> }) => Promise<Compiler>; css: string; sheets: Map<string, Promise<{ path: string; base: string; content: string }>> }
/** Entradas em cache por variante: sem preflight (plugins, o app já tem a base) e com preflight (murais, OPE-255). */
const inputsPromises = new Map<boolean, Promise<CompileInputs>>()

async function themeCss(): Promise<string> {
    return readFile(path.join(process.cwd(), THEME_FILE), "utf8")
}

/** Tema e folhas do Tailwind em cache (só leitura de disco); a instância do compilador NÃO é reaproveitada. */
async function compileInputs(preflight: boolean): Promise<CompileInputs> {
    let inputs = inputsPromises.get(preflight)
    if (!inputs) {
        inputs = (async () => {
            const { compile } = await import("tailwindcss")
            const theme = preflight ? `@import "tailwindcss/theme.css" layer(theme);` : `@import "tailwindcss/theme.css" theme(reference);`
            const base = preflight ? `\n@import "tailwindcss/preflight.css" layer(base);` : ""
            const css = `${theme}${base}\n${await themeCss()}\n@import "tailwindcss/utilities.css" layer(utilities);`
            return { compile: compile as CompileInputs["compile"], css, sheets: new Map() }
        })().catch((error: unknown) => {
            inputsPromises.delete(preflight)
            throw compilerUnavailable("Tailwind", error)
        })
        inputsPromises.set(preflight, inputs)
    }
    return inputs
}

/**
 * Um compilador NOVO por versão: o `build()` do Tailwind acumula os candidatos já vistos, então uma
 * instância compartilhada faria o CSS de um plugin levar as classes de todas as compilações anteriores
 * do processo (e o hash da mesma fonte mudaria com a ordem).
 */
/**
 * `require` do Node para resolver as folhas do Tailwind. Não importe `createRequire` de `node:module`: o Webpack do
 * build de produção reconhece a chamada e troca o resultado pelo próprio require, que aqui virava `undefined` ("Cannot
 * read properties of undefined (reading 'resolve')", murais sem estilo). `process.getBuiltinModule` passa intacto.
 */
function nodeRequire(): NodeJS.Require {
    const nodeModule = process.getBuiltinModule("node:module")
    return nodeModule.createRequire(path.join(process.cwd(), "package.json"))
}

async function newCompiler(preflight = false): Promise<Compiler> {
    const inputs = await compileInputs(preflight)
    try {
        const resolver = nodeRequire()
        return await inputs.compile(inputs.css, {
            base: process.cwd(),
            loadStylesheet: (id: string, base: string) => {
                const file = resolver.resolve(id, { paths: [base] })
                let sheet = inputs.sheets.get(file)
                if (!sheet) {
                    sheet = readFile(file, "utf8").then((content) => ({ path: file, base: path.dirname(file), content }))
                    sheet.catch(() => inputs.sheets.delete(file))
                    inputs.sheets.set(file, sheet)
                }
                return sheet
            },
        })
    } catch (error) {
        // Tailwind ou as folhas de estilo dele ausentes: falha da instalação, não das classes do plugin.
        throw compilerUnavailable("Tailwind", error)
    }
}

/** Candidatos a classe num texto qualquer (fonte de plugin, HTML ou JS de um mural). */
export function extractTextCandidates(text: string, into: Set<string> = new Set()): Set<string> {
    const keep = (token: string) => {
        if (token.length > 0 && token.length <= 120 && /^[!-~]+$/.test(token) && /[a-z]/.test(token)) into.add(token)
    }
    // Corte fino (código: `cn("a")`, `{x}`) e corte só por espaço e aspas, que preserva inteiras as classes com colchetes
    // e delimitadores internos: valores arbitrários (`grid-cols-[repeat(3,minmax(0,1fr))]`) e variantes de atributo
    // (`data-[state=open]:bg-primary`) (OPE-255). O Tailwind descarta o que não for utilidade.
    for (const token of text.split(/[\s"'`{}()<>;,=]+/)) keep(token)
    for (const token of text.split(/[\s"'`]+/)) if (/\[[^\]]*\]/.test(token)) keep(token)
    return into
}

/** Candidatos a classe nas fontes (o Tailwind descarta o que não for utilidade). */
export function extractClassCandidates(files: PluginSourceFile[]): string[] {
    const candidates = new Set<string>()
    for (const file of files) {
        if (!SOURCE_EXTENSIONS.test(file.path) || /\.test\.(ts|tsx)$/.test(file.path)) continue
        extractTextCandidates(file.content, candidates)
    }
    return [...candidates]
}

const hasRules = (css: string) => /\{/.test(css.replace(/\/\*[\s\S]*?\*\//g, ""))

/**
 * CSS das utilidades usadas (tema do app), num compilador novo. Com `preflight`, leva também a base do Tailwind e as
 * variáveis do tema (`@theme`) — usado pelos murais (OPE-255), que rodam num iframe sem o CSS do app.
 */
export async function compileUtilityCss(candidates: string[], options: { preflight?: boolean } = {}): Promise<string | null> {
    if (!candidates.length && !options.preflight) return null
    const compiler = await newCompiler(options.preflight === true)
    const css = compiler.build(candidates)
    return hasRules(css) ? css : null
}

/** CSS das classes usadas pelo plugin, ou `null` quando nenhuma utilidade foi encontrada. */
export async function compilePluginCss(files: PluginSourceFile[]): Promise<string | null> {
    return compileUtilityCss(extractClassCandidates(files))
}
