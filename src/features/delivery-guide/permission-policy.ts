/**
 * Permissões do agente do Guia da entrega (módulo PURO). Ele só lê a versão congelada do código, pelo git:
 * tudo o mais é negado na criação da sessão (vale a última regra que casa) e cada comando de terminal é
 * conferido aqui antes de rodar. O OpenCode manda em `resources` um texto por comando, com o
 * redirecionamento junto, e `*` quando não consegue separar o comando (opções como `--output`).
 */
export const DELIVERY_GUIDE_SESSION_PERMISSIONS = [
    { action: "*", resource: "*", effect: "deny" as const },
    { action: "shell", resource: "*", effect: "ask" as const },
]

/** Toda recusa leva mensagem: sem ela o OpenCode interrompe o turno em vez de avisar o agente. */
export const DELIVERY_GUIDE_REJECT_MESSAGE =
    "O guia da entrega só lê o código da versão, com um comando por vez: git show, git diff, git grep, git ls-tree ou git log. Sem redirecionamento, sem encadear comandos e sem opções que gravem arquivos."

const READ_COMMAND = /^git (show|diff|grep|ls-tree|log)(\s|$)/
/** Opções que gravam arquivo, abrem programa externo ou leem fora do repositório. O git aceita prefixos de opções longas. */
const FORBIDDEN_OPTION = /^(--ou.*|--op.*|--ext.*|--textc.*|--no-i.*|-O.*|-f.*)$/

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

export function isAllowedGuideCommand(command: string): boolean {
    const text = command.trim()
    if (!READ_COMMAND.test(text)) return false
    const args = readArguments(text)
    if (!args) return false
    const separator = args.indexOf("--")
    const options = separator >= 0 ? args.slice(2, separator) : args.slice(2)
    if (options.some((arg) => arg.startsWith("-") && isForbiddenOption(args[1]!, arg))) return false
    // Só o diff lê fora do repositório (`git diff /a /b`); nos demais, a barra pode ser o texto procurado.
    return args[1] !== "diff" || !args.slice(2).some((arg) => arg.startsWith("/") || /(^|[/:])\.\.(\/|$)/.test(arg))
}

function isForbiddenOption(subcommand: string, option: string): boolean {
    // `-f` do grep lê padrões de um arquivo; nas demais leituras não existe.
    if (subcommand === "grep" && /^-[a-zA-Z]*[Of]/.test(option) && !option.startsWith("--")) return true
    if (/^--f(i(l(e)?)?)?(=|$)/.test(option)) return true
    return FORBIDDEN_OPTION.test(option)
}

export function decideGuidePermission(permission: { action: string; resources: readonly string[] }): "once" | "reject" {
    return permission.action === "shell" && permission.resources.length === 1 && isAllowedGuideCommand(permission.resources[0]!) ? "once" : "reject"
}
