import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildMuralDocument, MURAL_CSP, MURAL_IFRAME_SANDBOX } from '@/features/routine-agents/murals/document'
import { MURAL_THEME_TOKENS, readThemeVars, themeVarsCss } from '@/features/routine-agents/murals/theme-tokens'

/** Documento isolado do mural (OPE-255, D1): CSP, sandbox, escapes e tokens do tema. */

const doc = (layout: Partial<{ html: string; css: string; js: string }> = {}, css: string | null = '.bg-card{}') =>
  buildMuralDocument({ layout: { html: '<div id="app"></div>', css: '', js: '', ...layout }, css, themeVars: { primary: '270 100% 50%', radius: '0.5rem' }, token: 'tok-1', parentOrigin: 'https://opex.test' })

describe('documento do mural', () => {
  it('a CSP é o primeiro elemento do <head> e bloqueia rede de scripts, liberando imagens externas', () => {
    const html = doc()
    const head = html.slice(html.indexOf('<head>') + '<head>'.length).trimStart()
    expect(head.startsWith('<meta http-equiv="Content-Security-Policy"')).toBe(true)
    expect(MURAL_CSP).toContain("connect-src 'none'")
    expect(MURAL_CSP).toContain('img-src * data: blob:')
    expect(MURAL_CSP).toContain("default-src 'none'")
    expect(MURAL_CSP).toContain("form-action 'none'")
    expect(MURAL_CSP).not.toMatch(/script-src[^;]*(https?:|\*)/)
    expect(MURAL_CSP).not.toContain('unsafe-eval')
    expect(html).toContain('<meta name="referrer" content="no-referrer">')
    expect(html).toContain('<html lang="pt-BR" class="dark">')
  })

  it('o sandbox não tem allow-same-origin, allow-top-navigation, allow-forms nem allow-modals', () => {
    const flags = MURAL_IFRAME_SANDBOX.split(' ')
    expect(flags).toEqual(expect.arrayContaining(['allow-scripts', 'allow-popups', 'allow-popups-to-escape-sandbox']))
    for (const flag of ['allow-same-origin', 'allow-top-navigation', 'allow-top-navigation-by-user-activation', 'allow-forms', 'allow-modals']) expect(flags).not.toContain(flag)
  })

  it('ordem: tokens, CSS gerado, base, CSS do agente, SDK, HTML e JS do agente; o SDK leva token e origem', () => {
    const html = doc({ css: '.meu{color:red}', js: 'window.x = 1' })
    const order = [':root { --primary: 270 100% 50%; --radius: 0.5rem; }', '.bg-card{}', '@layer base', '.meu{color:red}', 'window.parent.postMessage', '<div id="app"></div>', 'window.x = 1']
    const positions = order.map((piece) => html.indexOf(piece))
    expect(positions.every((position) => position >= 0)).toBe(true)
    expect([...positions].sort((a, b) => a - b)).toEqual(positions)
    expect(html).toContain('var TOKEN = "tok-1"')
    expect(html).toContain('var ORIGIN = "https://opex.test"')
    expect(html).toContain('//# sourceURL=mural.js')
  })

  it('o conteúdo do agente não fecha a tag em que está', () => {
    const html = doc({ js: 'const s = "</script><script>alert(1)</script>"; // <!--', css: '</style><img src=x onerror=y()>' })
    expect(html.match(/<\/script>/gi)).toHaveLength(2)
    expect(html).toContain('<\\/script><script>alert(1)<\\/script>')
    expect(html).toContain('<\\!--')
    expect(html).toContain('<\\/style>')
  })

  it('sem CSS gerado nem JS, as partes ficam de fora', () => {
    const html = doc({}, null)
    expect(html).not.toContain('.bg-card{}')
    expect(html).not.toContain('sourceURL=mural.js')
  })
})

describe('tokens do tema', () => {
  it('cobrem todo token do :root do globals.css e todo var(--x) do plugin-sdk/theme.css', () => {
    const globals = readFileSync(path.join(process.cwd(), 'src/app/globals.css'), 'utf8')
    const root = globals.slice(globals.indexOf(':root,'), globals.indexOf('color-scheme: dark'))
    const defined = [...root.matchAll(/--([a-z0-9-]+):/g)].map((match) => match[1]!)
    const theme = readFileSync(path.join(process.cwd(), 'plugin-sdk/theme.css'), 'utf8')
    const used = [...theme.matchAll(/var\(--([a-z0-9-]+)\)/g)].map((match) => match[1]!).filter((name) => !name.startsWith('radix'))
    expect(defined.length).toBeGreaterThan(20)
    for (const token of new Set([...defined, ...used])) expect(MURAL_THEME_TOKENS).toContain(token)
  })

  it('lê os valores calculados e saneia o bloco :root', () => {
    const values: Record<string, string> = { '--primary': ' 270 100% 50% ', '--card': 'x; } body { display:none', '--border': '' }
    const vars = readThemeVars({} as Element, () => ({ getPropertyValue: (name: string) => values[name] ?? '' }))
    expect(vars).toEqual({ primary: '270 100% 50%', card: 'x; } body { display:none' })
    expect(themeVarsCss(vars)).toBe(':root { --primary: 270 100% 50%; }')
  })
})
