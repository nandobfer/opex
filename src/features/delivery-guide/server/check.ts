import { shellQuote } from "@/features/agentic/preview-backup"
import { runHostCommandFull, type HostShellClient } from "@/features/sentinel-agent/server/host-shell"
import { nextPageRoute, pathnameOf, safePreviewPath } from "../preview-link"
import type { RawGuideItem } from "../schemas"
import type { DeliveryGuideItem } from "../types"

/** Conferência determinística do guia contra a árvore congelada (SOMENTE servidor). */

/** Só o código do app: documentação e testes citam nomes que podem não existir na tela. */
const CODE_ONLY = ["':(top)'", ...["**/*.md", "**/*.mdx", "**/__tests__/**", "**/*.test.*", "**/*.spec.*"].map((glob) => shellQuote(`:(top,exclude,glob)${glob}`))].join(" ")

/** Nome procurado no código: sem aspas nem contador no fim ("Forks (2)" → "Forks"); `null` = curto demais para provar algo. */
export function controlNeedle(control: string): string | null {
    const clean = control
        .replace(/^["'“”‘’«»`\s]+|["'“”‘’«»`\s]+$/g, "")
        .replace(/\s*\((?:\d+|N)\)$/i, "")
        .trim()
    return clean.length >= 2 ? clean : null
}

export function checkCommand(tree: string, items: readonly RawGuideItem[]): string {
    const lines: string[] = []
    items.forEach((item, index) => {
        item.controls.forEach((control, position) => {
            const needle = controlNeedle(control)
            if (needle) lines.push(`if git grep -I -i -F -q -e ${shellQuote(needle)} ${tree} -- ${CODE_ONLY}; then echo "OK c ${index} ${position}"; fi`)
        })
        const path = safePreviewPath(item.route?.path)
        if (!item.route || !path) return
        const file = item.route.file
        const page = nextPageRoute(file)
        if (page) {
            if (!page.dynamic && page.path === pathnameOf(path)) lines.push(`if git cat-file -e ${shellQuote(`${tree}:${file}`)} 2>/dev/null; then echo "OK r ${index}"; fi`)
            return
        }
        // Outras stacks: o arquivo indicado precisa declarar o caminho entre aspas. `/` sozinho não prova nada.
        const pathname = pathnameOf(path)
        if (pathname !== "/") lines.push(`if git grep -I -F -q ${['"', "'", "`"].map((quote) => `-e ${shellQuote(`${quote}${pathname}${quote}`)}`).join(" ")} ${tree} -- ${shellQuote(`:(top,literal)${file}`)}; then echo "OK r ${index}"; fi`)
    })
    return `sh -c ${shellQuote([...lines, "echo DONE"].join("\n"))}`
}

/** Item conferido: com nome não achado no código, as instruções não valem e ele não entra no guia. */
export interface CheckedItem {
    item: DeliveryGuideItem
    unconfirmed: string[]
}

/** Palavras que pedem um verbo em seguida: depois delas, "salvar alterações" é a ação, não o nome de um controle. */
const VERB_LEAD = String.raw`(?<!\p{L})(?:(?<!(?:vá|ir|vai|volte|voltar|navegue|navegar|role|rolar|passe|passar|mude|mudar|troque|trocar|alterne|alternar|olhe|olhar) )(?:para|ao)|sem|(?:antes|depois|em vez|a fim) de|após|deve[m]?|pode[m]?|poder|vai|vão|consegu(?:e|em|ir)|permit(?:e|em|ir)|precisa[m]?|tente|tentar)(?: (?:não|só|também))?`
const RUNNING_TEXT = new RegExp(
    // A segunda forma cobre a ação ligada a outra: "para validar e salvar alterações".
    String.raw`${VERB_LEAD} (?:\p{L}+[aei]r(?: [^.,;:!?\n]{0,60})? (?:e|ou) )?$`,
    "iu",
)

function wholeWord(name: string, flags: string): RegExp {
    return new RegExp(`(?<![\\p{L}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, flags)
}

/**
 * O texto cita `name` como controle da tela? Na dúvida, sim: não há lista de verbos que cubra todo jeito de mandar usar um
 * controle, e publicar um botão que não existe é pior do que omitir a mudança. Só não conta a expressão em minúsculas numa
 * posição que pede um verbo ("Clique em Aplicar para salvar alterações").
 */
function citesControl(text: string, name: string): boolean {
    const single = controlNeedle(name) === null
    const label = (controlNeedle(name) ?? name.trim()).normalize("NFC")
    for (const match of text.matchAll(wholeWord(label, single ? "gu" : "giu"))) {
        const before = text.slice(0, match.index)
        // Uma letra só no começo da frase pode ser o artigo "A".
        if (single && /\p{L}/u.test(label) && /(?:^|[.!?:]\s+|\n)$/.test(before)) continue
        if (/\p{Lu}/u.test(match[0]) || !RUNNING_TEXT.test(before)) return true
    }
    return false
}

/**
 * Nomes já recusados que as instruções do item corrigido ainda citam. Tirar o nome só de `controls` não basta: o passo
 * continuaria mandando usar o que não existe. O resultado esperado fica de fora ("o botão X não aparece mais" é válido).
 */
export function rejectedStillCited(item: Pick<RawGuideItem, "where" | "requirements" | "steps" | "controls">, unconfirmed: readonly string[], rejected: readonly string[]): string[] {
    const text = [item.where, ...item.requirements, ...item.steps].join("\n").normalize("NFC")
    const confirmed = item.controls.filter((name) => !unconfirmed.includes(name)).flatMap((name) => controlNeedle(name)?.normalize("NFC") ?? [])
    return rejected.filter((name) => {
        const label = (controlNeedle(name) ?? name.trim()).normalize("NFC")
        // Controle confirmado que contém o nome recusado ("Salvar alterações do pedido") não é citação dele.
        const longer = confirmed.filter((control) => control.length > label.length && wholeWord(label, "iu").test(control))
        return citesControl(
            longer.reduce((rest, control) => rest.replace(wholeWord(control, "giu"), "…"), text),
            name,
        )
    })
}

export async function checkItems(client: HostShellClient, input: { directory: string; tree: string; items: readonly RawGuideItem[]; plugin: boolean }, signal?: AbortSignal): Promise<CheckedItem[]> {
    const result = await runHostCommandFull(client, input.directory, checkCommand(input.tree, input.items), { maxBytes: 200_000, timeoutMs: 60_000, signal })
    if (result.exitCode !== 0 || !/^DONE\s*$/m.test(result.output)) throw new Error("Não foi possível conferir o guia no código da versão")
    const found = new Set(result.output.split("\n").map((line) => line.trim()))
    return input.items.map((item, index) => {
        const unconfirmed = item.controls.filter((_, position) => !found.has(`OK c ${index} ${position}`))
        const routed = !input.plugin && !unconfirmed.length && found.has(`OK r ${index}`)
        return { item: { title: item.title, where: item.where, requirements: item.requirements, steps: item.steps, expected: item.expected, previewPath: routed ? safePreviewPath(item.route?.path) : null }, unconfirmed }
    })
}
