import { extractModelJson } from "@/lib/ai/model-json"
import { rawGuideSchema, type RawGuideItem } from "./schemas"

export type ParsedGuide = { ok: true; items: RawGuideItem[] } | { ok: false; error: string }

/** Resposta do agente → lista de mudanças (o último objeto JSON do texto), sem repetições idênticas. */
export function parseGuide(text: string): ParsedGuide {
    const raw = extractModelJson(text, { from: "last" })
    if (raw === null) return { ok: false, error: "a resposta não trouxe o JSON pedido" }
    const parsed = rawGuideSchema.safeParse(raw)
    if (!parsed.success) {
        const issue = parsed.error.issues[0]
        return { ok: false, error: `${issue?.path.join(".") || "items"}: ${issue?.message ?? "formato inválido"}`.slice(0, 300) }
    }
    const seen = new Set<string>()
    const items = parsed.data.items.filter((item) => {
        // Mesmo título com outro conteúdo é outra mudança.
        const key = JSON.stringify({ ...item, title: item.title.toLocaleLowerCase("pt-BR") })
        if (seen.has(key)) return false
        seen.add(key)
        return true
    })
    return { ok: true, items }
}

const CODE_FILE = /(?:^|[\s(`"'])(?:[\w@.[\]-]+\/)*[\w.[\]-]+\.(?:tsx?|jsx?|mjs|cjs|py|go|rs|java|cs|php|rb|css|scss|sql|ya?ml)\b/i
const COMMIT = /\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/

/** Itens cujo texto cita arquivo de código ou commit (não ajudam quem vai conferir). */
export function technicalItems(items: readonly RawGuideItem[]): string[] {
    return items.filter((item) => [item.title, item.where, item.expected, ...item.requirements, ...item.steps].some((text) => CODE_FILE.test(text) || COMMIT.test(text))).map((item) => item.title)
}
