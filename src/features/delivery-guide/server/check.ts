import { shellQuote } from "@/features/agentic/preview-backup"
import { runHostCommandFull, type HostShellClient } from "@/features/sentinel-agent/server/host-shell"
import { nextPageRoute, pathnameOf, safePreviewPath } from "../preview-link"
import type { RawGuideItem } from "../schemas"
import type { DeliveryGuideItem } from "../types"
import { provesCloseIcon } from "./close-icon"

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

/** "X" é curto demais para procurar como nome: quem o prova é o caminho de componentes em `closeIcon` (`close-icon.ts`). */
const CLOSE_ICON_NAME = /^["'“‘«]?[Xx×]["'”’»]?$/
/** Como as instruções citam esse ícone: "no X", "em “X”", "no botão X", "no ícone de fechar". "Eixo X" não é ele. */
const CLOSE_ICON = String.raw`(?:(?<=(?<!\p{L})(?:n?o|em|botão|ícone) ["'“‘«]?)[X×]|(?<=(?:botão|ícone) ["'“‘«]?)(?:de |para )?[Ff]echar)`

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
    /** A parte da tela que as instruções nomeiam desenha um X de fechar. */
    closeIcon: boolean
}

function instructionsOf(item: Pick<RawGuideItem, "where" | "requirements" | "steps">): string {
    return [item.where, ...item.requirements, ...item.steps].join("\n").normalize("NFC")
}

/** O que pode vir entre a palavra que pede um verbo e a expressão: "não", ou outra ação ligada a ela ("validar e "). */
const ACTION_TAIL = String.raw`(?: (?:não|só|também))? (?:\p{L}+[aei]r(?: [^.,;:!?\n]{0,60})? (?:e|ou) )?$`

/** Palavras que sempre pedem um verbo: depois delas, "salvar alterações" é a ação, não o nome de um controle. */
const VERB_LEAD = new RegExp(String.raw`(?<!\p{L})(?:sem|(?:antes|depois|em vez|a fim) de|após|deve[m]?|pode[m]?|poder|vai|vão|consegu(?:e|em|ir)|permit(?:e|em|ir)|precisa[m]?|tente|tentar)${ACTION_TAIL}`, "iu")

/** "para" e "ao" também indicam direção ("vá direto para..."): só valem como finalidade abrindo a frase ou depois do uso de um controle confirmado. */
const PURPOSE_OPENING = new RegExp(String.raw`(?:^|\n|[.!?]\s+)(para|ao)${ACTION_TAIL}`, "iu")
const USE_CONTROL = String.raw`(?<!\p{L})(?:[Cc]li(?:que|car|cando)|[Tt]o(?:que|car)|[Aa]pert(?:e|ar)|[Pp]ression(?:e|ar)|[Aa]cion(?:e|ar)|[Uu]s(?:e|ar)|[Ee]scolh(?:a|er)|[Ss]elecion(?:e|ar)|[Mm]ar(?:que|car))(?: (?:em|n?[oa]))?(?: (?:botão|aba|menu|opção|campo|link|ícone))? ["'“‘«]?`

/**
 * Ordem de operar o controle depois do nome: "e clique nele", "selecione-o", "use esse botão". Só o pronome não basta: "neste
 * campo" e "confira os valores nele" dizem onde a ação acontece, e "revise-as" retoma as alterações, não o controle.
 */
const CONTROL_REFERENCE = (() => {
    const point = "clic|cliqu|toc|toqu|apert|pression"
    // Lista única: todo verbo daqui vale com pronome ("abra-o", "abra ele", "e o abra") e com o nome do tipo ("abra esse menu").
    const operate = `${point}|acion|us|utiliz|escolh|selecion|marc|marqu|desmarc|desmarqu|abr|ativ|desativ|habilit|expand|arrast|localiz|encontr|procur`
    const ending = String.raw`(?:a|e|ar|er|ir|ando|endo|indo|á|ê|i)`
    const again = "(?: (?:de novo|novamente|duas vezes|então|depois|também))?"
    const named = "es[st][ea] (?:botão|aba|menu|opção|campo|link|ícone)"
    // Referência indireta: "clique na opção correspondente", "use o botão no rodapé" (sem dizer qual), "pela respectiva opção".
    const kind = "(?:botão|opção|controle|comando|link|ícone|atalho)"
    const vague = "(?:correspondente|equivalente|respectiv[oa]|adequad[oa]|apropriad[oa]|cert[oa]|relacionad[oa]|indicad[oa]|em questão|(?:com|de) (?:ess|est|o mesm|mesm)[eo] nome)"
    const orders = [
        // "nele" só com verbo de clique: "escolha nele outro valor" é lugar.
        `(?:${point})${ending}${again} (?:em cima d|n|em |sobre )(?:el[ea]|${named})`,
        `(?:${operate})${ending}-[ln]?[oa]`,
        `(?:${operate})${ending}${again} (?:por )?(?:el[ea]|${named})`,
        `(?:${operate})${ending}${again} (?:n|em |sobre |pel)?[oa] (?:${kind}(?= n[oa] | d[oa] | e |[.,;:!?)]|$)|item ${vague})`,
        `(?:${kind} ${vague}|(?:respectiv[oa]|devid[oa]) ${kind})`,
        "(?:e|então|depois) [oa] (?:acione|use|utilize|selecione|marque|abra|ative|expanda|localize|encontre|procure)",
    ]
    return new RegExp(String.raw`(?<!\p{L})(?:${orders.join("|")})(?!\p{L})`, "giu")
})()

/** Negação que alcança o que vem logo depois: "sem usar", "não é preciso clicar em", "em vez de". */
const NEGATION = String.raw`(?<!\p{L})(?:[Ss]em|[Nn]ão|[Nn]unca|[Nn]em|[Ee]vite|[Ee]m vez de|[Aa]o invés de)`
/**
 * Palavras entre a negação e o verbo ("não é preciso clicar"). "e" e "então" só começam outra ordem se o verbo seguinte não for
 * infinitivo: "sem sair e então clique em" manda clicar; "evite então pressionar" e "evite sair e pressionar" continuam negando.
 */
const NEGATED_GAP = (() => {
    const infinitive = String.raw`\p{L}+[aei]r(?!\p{L})`
    const adverb = `(?: (?:então|depois)(?= ${infinitive}))?`
    return String.raw`(?:${adverb} (?!(?:e|mas|então|depois) (?!(?:(?:então|depois) )?${infinitive}))[^\s.,;:!?]+){0,2}${adverb}`
})()
/** Quantas vezes, como ou por quanto tempo: "pressione uma vez a tecla Esc". */
const FREQUENCY = String.raw`(?:,? (?:(?:mais )?uma vez|outra vez|[\p{L}\d]+ vezes|de novo|novamente|só|apenas|somente|então|também|\p{L}+mente|por [\p{L}\d]+ (?:segundos?|instantes?)),?){0,2}`

/**
 * Tecla que o passo manda acionar: "Para salvar alterações, pressione Enter". Identifica a ação sem depender de controle na
 * tela, mas não é um controle que "selecione-o" possa retomar.
 */
const USE_KEY = (() => {
    const key = String.raw`Enter|Return|Esc|Escape|Tab|Espaço|Delete|Backspace|F\d{1,2}|(?:Ctrl|Control|Cmd|Command|Alt|Option|Shift)(?: ?\+ ?[\p{L}\p{N}]+)+`
    const press = String.raw`(?:(?:pression|apert|tecl|us|utiliz|acion|toc|toqu|segur|digit|cliqu|clic)(?:e|ar|ando)|dê|dar|dando)${FREQUENCY}(?: (?:em|um|n?[oa]s?))?(?: (?:teclas?|atalho|combinação))?`
    return String.raw`(?<!\p{L})(?:${press}|com|(?:com [oa]s?|pel[oa]s?) (?:teclas?|atalho|combinação)) ["'“‘«]?(?:${key})(?![\p{L}\p{N}])`
})()
const ORDERS_KEY = new RegExp(String.raw`(?<!${NEGATION}${NEGATED_GAP} )${USE_KEY}`, "iu")
const KEY_PURPOSE = new RegExp(String.raw`${USE_KEY}["'”’»]?${FREQUENCY}(?: (?:em|n[oa]s?|d[oa]s?) (?:(?! (?:e|ou) )[^.,;:!?\n]){1,40})? (?:para|ao)${ACTION_TAIL}`, "iu")

function wholeWord(name: string, flags: string): RegExp {
    return new RegExp(`(?<![\\p{L}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, flags)
}

/**
 * O texto cita `name` como controle da tela? Na dúvida, sim: não há lista de verbos que cubra todo jeito de mandar usar um
 * controle, e publicar um botão que não existe é pior do que omitir a mudança. Só não conta a expressão em minúsculas que é
 * claramente a ação ("Clique em Aplicar para salvar alterações", com Aplicar em `confirmed`). E a instrução precisa dizer qual
 * controle usar: "Para X, ..." exige um confirmado ou uma tecla a acionar, e "selecione-o" ou "a opção correspondente" sem um
 * confirmado antes remetem ao nome recusado.
 */
function citesControl(text: string, name: string, confirmed: readonly string[], closeIcon: boolean): boolean {
    const single = controlNeedle(name) === null
    const label = (controlNeedle(name) ?? name.trim()).normalize("NFC")
    const controls = [...confirmed.map((control) => control.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), ...(closeIcon ? [CLOSE_ICON] : [])].join("|")
    // "ao lado do botão Aplicar" só localiza e "sem usar Aplicar" descarta: nenhum diz que é Aplicar o controle a usar.
    const discarded = String.raw`${NEGATION}(?:${NEGATED_GAP} (?:clic|cliqu|toc|toqu|apert|pression|acion|us|utiliz|escolh|selecion|marc|marqu|abr)\p{L}*)?(?: (?:em|n?[oa]))?(?: (?:botão|aba|menu|opção|campo|link|ícone))? ["'“‘«]?`
    const identified = new RegExp(String.raw`(?<!${discarded})(?<!(?:lado|abaixo|embaixo|acima|cima|perto|longe|dentro|fora|direita|esquerda|antes|depois) d[eoa] (?:(?:botão|aba|menu|opção|campo|link|ícone) )?["'“‘«]?)(?<![\p{L}\p{N}])(?:${controls})(?![\p{L}\p{N}])`, "u")
    // Entre o controle e "para" cabe só onde ele fica ("Aplicar no rodapé para..."); outra ação ali muda o sentido do "para".
    const purpose = new RegExp(String.raw`${USE_CONTROL}(?:${controls})["'”’»]?(?: (?:em|n[oa]s?|d[oa]s?) (?:(?! (?:e|ou) )[^.,;:!?\n]){1,40})? (?:[Pp]ara|[Aa]o)${ACTION_TAIL}`, "u")
    const ordersControl = new RegExp(String.raw`(?<!${NEGATION}${NEGATED_GAP} )${USE_CONTROL}(?:${controls})(?![\p{L}\p{N}])`, "u")
    for (const match of text.matchAll(wholeWord(label, single ? "gu" : "giu"))) {
        const before = text.slice(0, match.index)
        // Uma letra só no começo da frase pode ser o artigo "A".
        if (single && /\p{L}/u.test(label) && /(?:^|[.!?:]\s+|\n)$/.test(before)) continue
        const opening = PURPOSE_OPENING.exec(before)
        if (/\p{Lu}/u.test(match[0])) return true
        if (!opening && !VERB_LEAD.test(before)) {
            if (!purpose.test(before) && !KEY_PURPOSE.test(before)) return true
            // "Não pressione Escape para fechar painel" só vale se o passo, ou um seguinte, mandar usar outra coisa.
            const steps = text.slice(before.lastIndexOf("\n") + 1)
            if (!ordersControl.test(steps) && !ORDERS_KEY.test(steps)) return true
        }
        // O controle pode vir no passo seguinte ("Para salvar alterações, preencha o nome" / "Clique em Aplicar").
        const instruction = opening?.[1]?.toLowerCase() === "para" ? text.slice(opening.index) : null
        if (instruction !== null && !identified.test(instruction) && !ORDERS_KEY.test(instruction)) return true
        const rest = text.slice(match.index + match[0].length).split("\n", 1)[0]!
        for (const reference of rest.matchAll(CONTROL_REFERENCE)) if (!identified.test(rest.slice(0, reference.index))) return true
    }
    return false
}

/**
 * Nomes já recusados que as instruções do item corrigido ainda citam. Tirar o nome só de `controls` não basta: o passo
 * continuaria mandando usar o que não existe. O resultado esperado fica de fora ("o botão X não aparece mais" é válido).
 */
export function rejectedStillCited(item: Pick<RawGuideItem, "where" | "requirements" | "steps" | "controls">, unconfirmed: readonly string[], rejected: readonly string[], closeIcon = false): string[] {
    const text = instructionsOf(item)
    const confirmed = item.controls.filter((name) => !unconfirmed.includes(name)).flatMap((name) => controlNeedle(name)?.normalize("NFC") ?? [])
    return rejected.filter((name) => {
        // O X recusado por falta de prova vale quando a correção a traz.
        if (closeIcon && CLOSE_ICON_NAME.test(name.trim())) return false
        const label = (controlNeedle(name) ?? name.trim()).normalize("NFC")
        // Controle confirmado que contém o nome recusado ("Salvar alterações do pedido") não é citação dele.
        const longer = confirmed.filter((control) => control.length > label.length && wholeWord(label, "iu").test(control))
        return citesControl(
            longer.reduce((rest, control) => rest.replace(wholeWord(control, "giu"), "…"), text),
            name,
            [...confirmed, "…"],
            // O que se provou foi um ícone de fechar: ele não serve para cancelar uma edição nem para salvar.
            closeIcon && /^(?:fechar|close)(?!\p{L})/iu.test(label),
        )
    })
}

async function readFiles(client: HostShellClient, input: { directory: string; tree: string; items: readonly RawGuideItem[] }, signal?: AbortSignal): Promise<Map<string, string>> {
    const files = new Map<string, string>()
    for (const file of new Set(input.items.flatMap((item) => item.closeIcon?.map((link) => link.file) ?? []))) {
        const result = await runHostCommandFull(client, input.directory, `git show ${shellQuote(`${input.tree}:${file}`)}`, { maxBytes: 500_000, timeoutMs: 60_000, signal })
        if (result.exitCode === 0) files.set(file, result.output)
    }
    return files
}

export async function checkItems(client: HostShellClient, input: { directory: string; tree: string; items: readonly RawGuideItem[]; plugin: boolean }, signal?: AbortSignal): Promise<CheckedItem[]> {
    const result = await runHostCommandFull(client, input.directory, checkCommand(input.tree, input.items), { maxBytes: 200_000, timeoutMs: 60_000, signal })
    if (result.exitCode !== 0 || !/^DONE\s*$/m.test(result.output)) throw new Error("Não foi possível conferir o guia no código da versão")
    const found = new Set(result.output.split("\n").map((line) => line.trim()))
    const files = await readFiles(client, input, signal)
    return input.items.map((item, index) => {
        const closeIcon = item.closeIcon !== null && provesCloseIcon(instructionsOf(item), item.closeIcon, files)
        const unconfirmed = item.controls.filter((control, position) => !found.has(`OK c ${index} ${position}`) && !(closeIcon && CLOSE_ICON_NAME.test(control.trim())))
        const routed = !input.plugin && !unconfirmed.length && found.has(`OK r ${index}`)
        return { item: { title: item.title, where: item.where, requirements: item.requirements, steps: item.steps, expected: item.expected, previewPath: routed ? safePreviewPath(item.route?.path) : null }, unconfirmed, closeIcon }
    })
}
