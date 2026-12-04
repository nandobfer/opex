import type { MuralLayout } from "./schemas"
import { muralSdkSource } from "./sdk"
import { themeVarsCss, type MuralThemeVars } from "./theme-tokens"

/**
 * Documento de um mural (OPE-255, D1, módulo PURO), usado como `srcdoc` de um `<iframe sandbox>` SEM
 * `allow-same-origin` (origin opaca: o JS do mural não lê cookie, `localStorage` do app nem chama a API do Opex).
 * A CSP vai num `<meta>` como primeiro elemento do `<head>`: sem rede de scripts (`connect-src 'none'`), sem script
 * nem fonte externa, imagens externas liberadas. Ordem: CSP, referrer, tokens do tema, base, CSS gerado, CSS do
 * agente, SDK, HTML do agente e, por fim, o JS do agente.
 */

export const MURAL_CSP = [
    "default-src 'none'",
    "script-src 'unsafe-inline'",
    "style-src 'unsafe-inline'",
    "img-src * data: blob:",
    "media-src * data: blob:",
    "font-src data:",
    "connect-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    "frame-src 'none'",
    "worker-src 'none'",
    "object-src 'none'",
].join("; ")

/** Sem `allow-same-origin`, `allow-top-navigation`, `allow-forms` nem `allow-modals`. */
export const MURAL_IFRAME_SANDBOX = "allow-scripts allow-popups allow-popups-to-escape-sandbox"

/** Na camada `base` (depois do CSS gerado, que declara a ordem das camadas): utilidades e o CSS do agente vencem. */
const BASE_CSS = [
    "@layer base {",
    "html { color-scheme: dark; }",
    "body { margin: 0; background: transparent; color: hsl(var(--foreground)); font-family: ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; font-size: 14px; line-height: 1.5; }",
    "*, ::before, ::after { border-color: hsl(var(--border)); }",
    "::selection { background: hsl(var(--primary) / 0.45); }",
    "::-webkit-scrollbar { width: 5px; height: 5px; }",
    "::-webkit-scrollbar-thumb { background: hsl(var(--primary) / 0.35); border-radius: 999px; }",
    "}",
].join("\n")

/** Impede que o conteúdo feche a tag em que está (`</style>`, `</script>`, `<!--`). */
export const escapeStyle = (css: string) => css.replace(/<\/(style)/gi, "<\\/$1")
export const escapeScript = (js: string) => js.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--")

export interface MuralDocumentInput {
    layout: MuralLayout
    /** Utilidades Tailwind geradas no servidor (com a base); `null` = sem. */
    css: string | null
    themeVars: MuralThemeVars
    /** Token aleatório deste carregamento (toda mensagem da ponte o leva). */
    token: string
    /** Origem da página do Opex (destino do `postMessage` do SDK). */
    parentOrigin: string
}

export function buildMuralDocument(input: MuralDocumentInput): string {
    const js = input.layout.js.trim() ? `<script>\n${escapeScript(input.layout.js)}\n//# sourceURL=mural.js\n</script>` : ""
    return [
        "<!doctype html>",
        '<html lang="pt-BR" class="dark">',
        "<head>",
        `<meta http-equiv="Content-Security-Policy" content="${MURAL_CSP}">`,
        '<meta name="referrer" content="no-referrer">',
        '<meta name="viewport" content="width=device-width, initial-scale=1">',
        `<style>${escapeStyle(themeVarsCss(input.themeVars))}</style>`,
        input.css ? `<style>${escapeStyle(input.css)}</style>` : "",
        `<style>${BASE_CSS}</style>`,
        input.layout.css.trim() ? `<style>${escapeStyle(input.layout.css)}</style>` : "",
        `<script>${escapeScript(muralSdkSource({ token: input.token, parentOrigin: input.parentOrigin }))}</script>`,
        "</head>",
        "<body>",
        input.layout.html,
        js,
        "</body>",
        "</html>",
    ]
        .filter(Boolean)
        .join("\n")
}
