import { createHash } from "node:crypto"
import { compileUtilityCss, extractTextCandidates } from "@/features/plugins/server/compiler/tailwind"
import { routineLog } from "../shared"

/**
 * CSS do tema dentro de um mural (OPE-255): as utilidades Tailwind usadas no HTML e no JS do layout, geradas pelo
 * mesmo compilador dos plugins (`compileUtilityCss`), com a base (preflight), porque o iframe não herda o CSS do app.
 * Guardado em memória pela hash do layout (até 100 entradas). Falhou: o mural segue sem as utilidades, com aviso.
 */

const MAX_ENTRIES = 100
const cache = new Map<string, Promise<string | null>>()

export const MURAL_CSS_WARNING = "Os estilos do tema não puderam ser gerados agora: o mural aparece sem as classes do Opex. Recarregue a página em instantes."

export async function muralUtilitiesCss(layout: { html: string; js: string }): Promise<{ css: string | null; warning: string | null }> {
    const key = createHash("sha256").update(layout.html).update("\u0000").update(layout.js).digest("hex")
    let pending = cache.get(key)
    if (!pending) {
        const candidates = extractTextCandidates(layout.js, extractTextCandidates(layout.html))
        pending = compileUtilityCss([...candidates], { preflight: true })
        cache.set(key, pending)
        if (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value!)
        pending.catch(() => cache.delete(key))
    } else {
        // Recente vai para o fim (LRU simples).
        cache.delete(key)
        cache.set(key, pending)
    }
    try {
        return { css: await pending, warning: null }
    } catch (error) {
        routineLog.warn({ err: error instanceof Error ? error.message : String(error) }, "[routine-agents] CSS do mural indisponível")
        return { css: null, warning: MURAL_CSS_WARNING }
    }
}
