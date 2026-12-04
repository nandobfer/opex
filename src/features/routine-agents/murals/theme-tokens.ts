/**
 * Tokens do tema do Opex repassados ao mural (OPE-255, módulo PURO). Os valores moram no `:root` de
 * `src/app/globals.css`; o iframe do mural não herda o CSS do app, então a aba lê os valores calculados no
 * contêiner do mural (respeita uma `--primary` sobrescrita pela página) e os injeta no `:root` do documento.
 * Um teste confere que todo token do `globals.css` e todo `var(--x)` do `plugin-sdk/theme.css` estão aqui.
 */

export const MURAL_THEME_TOKENS = [
    "background",
    "foreground",
    "card",
    "card-foreground",
    "popover",
    "popover-foreground",
    "primary",
    "primary-foreground",
    "agent-primary",
    "agent-primary-foreground",
    "agent-ring",
    "secondary",
    "secondary-foreground",
    "muted",
    "muted-foreground",
    "accent",
    "accent-foreground",
    "destructive",
    "destructive-foreground",
    "border",
    "input",
    "ring",
    "sidebar",
    "sidebar-foreground",
    "sidebar-primary",
    "sidebar-primary-foreground",
    "sidebar-accent",
    "sidebar-accent-foreground",
    "sidebar-border",
    "radius",
    "chart-1",
    "chart-2",
    "chart-3",
    "chart-4",
    "chart-5",
    "chart-6",
    "chart-7",
    "chart-8",
    "chart-9",
    "chart-10",
    "chart-positive-1",
    "chart-positive-2",
    "chart-info-1",
    "chart-info-2",
    "chart-info-3",
    "chart-negative-1",
    "chart-negative-2",
    "chart-negative-3",
    "md-heading",
    "md-strong",
    "md-code",
    "md-quote",
    "agent-tool",
] as const

export type MuralThemeVars = Record<string, string>

/** Valores calculados dos tokens num elemento (vazio = token ausente, fica de fora). */
export function readThemeVars(element: Element, read: (element: Element) => Pick<CSSStyleDeclaration, "getPropertyValue"> = (el) => getComputedStyle(el)): MuralThemeVars {
    const style = read(element)
    const vars: MuralThemeVars = {}
    for (const token of MURAL_THEME_TOKENS) {
        const value = style.getPropertyValue(`--${token}`).trim()
        if (value) vars[token] = value
    }
    return vars
}

/** Bloco `:root { --x: valor; }` (valores saneados: sem `;`, `{`, `}` nem `<`). */
export function themeVarsCss(vars: MuralThemeVars): string {
    const lines = Object.entries(vars)
        .filter(([name, value]) => /^[a-z0-9-]+$/.test(name) && !/[;{}<]/.test(value))
        .map(([name, value]) => `--${name}: ${value};`)
    return `:root { ${lines.join(" ")} }`
}
