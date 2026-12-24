/**
 * Permissões do agente do Guia da entrega (módulo PURO). Ele só lê a versão congelada do código, pelo git:
 * tudo o mais é negado na criação da sessão (vale a última regra que casa) e cada comando de terminal é
 * conferido aqui antes de rodar: só passam consultas de formato fixo presas à árvore e à base reservadas. O OpenCode manda em `resources` um texto por comando, com o
 * redirecionamento junto, e `*` quando não consegue separar o comando (opções como `--output`).
 */
export const DELIVERY_GUIDE_SESSION_PERMISSIONS = [
    { action: "*", resource: "*", effect: "deny" as const },
    { action: "shell", resource: "*", effect: "ask" as const },
]

/** Toda recusa leva mensagem: sem ela o OpenCode interrompe o turno em vez de avisar o agente. */
export const DELIVERY_GUIDE_REJECT_MESSAGE =
    "O guia da entrega só lê a versão reservada, com um comando por vez e o identificador completo da ARVORE ou da BASE: git diff [opções] BASE ARVORE -- 'caminho'; git show 'ARVORE:caminho'; git grep [opções] 'texto' ARVORE -- 'caminho'; git ls-tree [opções] ARVORE 'pasta/'. Sem redirecionar nem encadear."

/** O que a geração pode ler: a árvore e a base reservadas para ela. */
export interface GuideReadScope {
    tree: string
    base: string
}

/** Opções liberadas por consulta; qualquer outra é recusada (as que gravam, executam ou leem o checkout). */
const DIFF_OPTION = /^(--stat(=\d+(,\d+)*)?|--numstat|--shortstat|--summary|--name-only|--name-status|--no-color|--no-renames|--diff-filter=[A-Za-z]+|--unified=\d+|-U\d+|-M|-w|-p)$/
const GREP_OPTION = /^(-(?=.)[nilIwcEFPGhHoLrpW]*([ABCm]\d+)?|--line-number|--ignore-case|--files-with-matches|--name-only|--fixed-strings|--extended-regexp|--perl-regexp|--word-regexp|--count|--only-matching|--show-function|--function-context|--heading|--break|--no-color|--(context|after-context|before-context|max-count)=\d+)$/
/** `-n -e 'texto'` e `-A 3`: a opção usa o argumento seguinte. */
const GREP_PATTERN_OPTION = /^-[nilIwcEFPGhHoLrpW]*e$/
const GREP_NUMBER_OPTION = /^-[nilIwcEFPGhHoLrpW]*[ABCm]$/
const LS_TREE_OPTION = /^(-[rtdl]+|--name-only|--name-status|--long|--full-name|--full-tree)$/

/** Quebra o comando em argumentos; `null` se houver algo que o shell interpretaria (encadear, redirecionar, substituir). */
export function readArguments(command: string): string[] | null {
    const args: string[] = []
    let current = ""
    let open = false
    let quote: "'" | '"' | null = null
    for (let index = 0; index < command.length; index += 1) {
        const char = command[index]!
        if (quote === "'") {
            if (char === "'") quote = null
            else current += char
        } else if (quote === '"') {
            if (char === '"') quote = null
            else if (char === "$" || char === "`") return null
            else if (char === "\\") {
                index += 1
                if (index >= command.length) return null
                current += `\\${command[index]!}`
            } else current += char
        } else if (char === "'" || char === '"') {
            quote = char
            open = true
        } else if (char === " " || char === "\t") {
            if (open || current) args.push(current)
            current = ""
            open = false
        } else if (/[|&;<>`$\\\n\r(){}#~*?![\]]/.test(char)) return null
        else current += char
    }
    if (quote) return null
    if (open || current) args.push(current)
    return args
}

/**
 * Aceita só as quatro consultas, sempre com a árvore ou a base reservada pelo identificador completo. Sem ele, o
 * git leria o checkout ativo, que pode ser de outra versão ou de outra mesa.
 */
export function isAllowedGuideCommand(command: string, scope: GuideReadScope): boolean {
    const args = readArguments(command.trim())
    if (!args || args[0] !== "git") return false
    const separator = args.indexOf("--")
    const main = args.slice(2, separator >= 0 ? separator : undefined)
    const paths = separator >= 0 ? args.slice(separator + 1) : []
    const frozen = (value: string | undefined) => value === scope.tree || value === scope.base
    const frozenPath = (value: string | undefined) => value !== undefined && (value.startsWith(`${scope.tree}:`) || value.startsWith(`${scope.base}:`))
    switch (args[1]) {
        case "diff": {
            const revisions = main.filter((arg) => !arg.startsWith("-"))
            const outside = paths.some((path) => path.startsWith("/") || /(^|[/:])\.\.(\/|$)/.test(path))
            return main.every((arg) => !arg.startsWith("-") || DIFF_OPTION.test(arg)) && revisions.length === 2 && revisions[0] === scope.base && revisions[1] === scope.tree && !outside
        }
        case "show":
            return separator < 0 && main.length > 0 && main.every((arg) => arg === scope.tree || frozenPath(arg))
        case "grep": {
            let index = 0
            let pattern = false
            for (; main[index]?.startsWith("-"); index += 1) {
                const option = main[index]!
                if (GREP_PATTERN_OPTION.test(option)) {
                    pattern = true
                    index += 1
                    if (main[index] === undefined) return false
                } else if (GREP_NUMBER_OPTION.test(option)) {
                    index += 1
                    if (!/^\d+$/.test(main[index] ?? "")) return false
                } else if (!GREP_OPTION.test(option)) return false
            }
            const rest = main.slice(index)
            return rest.length === (pattern ? 1 : 2) && frozen(rest.at(-1))
        }
        case "ls-tree": {
            const start = main.findIndex((arg) => !arg.startsWith("-"))
            if (separator >= 0 || start < 0) return false
            return main.slice(0, start).every((arg) => LS_TREE_OPTION.test(arg)) && (frozen(main[start]) || frozenPath(main[start])) && main.slice(start + 1).every((arg) => !arg.startsWith("-"))
        }
        default:
            return false
    }
}

export function decideGuidePermission(permission: { action: string; resources: readonly string[] }, scope: GuideReadScope): "once" | "reject" {
    return permission.action === "shell" && permission.resources.length === 1 && isAllowedGuideCommand(permission.resources[0]!, scope) ? "once" : "reject"
}
