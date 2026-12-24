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

/** Texto que apresenta um controle logo antes do nome: aspas, "clique em", "escolha", "botão"... */
const CONTROL_LEAD_IN = new RegExp(
    [
        `["'“‘«\`*]$`,
        String.raw`(?<!\p{L})(?:cli(?:que|car|cando)|toque|tocar|aperte|apertar|pressione|pressionar|acione|acionar)(?: (?:em|n?[oa]s?|sobre))? $`,
        String.raw`(?<!\p{L})(?:escolha|escolher|selecione|selecionar|marque|marcar|abra|abrir|use|usar) $`,
        String.raw`(?<!\p{L})(?:bot(?:ão|ões)|abas?|menus?|op(?:ção|ções)|campos?|links?|ícones?|atalhos?)(?: de)? $`,
        // Segundo alvo do mesmo clique: "Clique em Aplicar e depois em ...".
        String.raw`(?<!\p{L})(?:clique|clicar|toque|tocar)(?!\p{L})[^.!?\n]* em $`,
    ].join("|"),
    "iu",
)

function wholeWord(name: string, flags: string): RegExp {
    return new RegExp(`(?<![\\p{L}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, flags)
}

/** O texto cita `name` como controle da tela? A mesma expressão em texto corrido ("para salvar alterações") não conta. */
function citesControl(text: string, name: string): boolean {
    const single = controlNeedle(name) === null
    const label = (controlNeedle(name) ?? name.trim()).normalize("NFC")
    for (const match of text.matchAll(wholeWord(label, single ? "gu" : "giu"))) {
        const before = text.slice(0, match.index)
        // Símbolo ("+", "×") não aparece em texto corrido.
        if (CONTROL_LEAD_IN.test(before) || !/[\p{L}\p{N}]/u.test(label)) return true
        // Nome de controle vem com inicial maiúscula. Uma letra só no começo da frase pode ser o artigo "A".
        if (/^\P{L}*\p{Lu}/u.test(match[0]) && !(single && /(?:^|[.!?:]\s+|\n)$/.test(before))) return true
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
