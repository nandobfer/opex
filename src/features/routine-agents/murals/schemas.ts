import { z } from "zod"
import { MURAL_DESCRIPTION_MAX, MURAL_LAYOUT_LIMITS, MURAL_LAYOUT_PARTS, MURAL_MAX_OPS, MURAL_NAME_MAX, MURAL_NAME_MIN } from "./limits"

/**
 * Contratos dos murais (OPE-255, módulo PURO): operações nos dados (JSON Patch + `[campo=valor]`), criação, layout,
 * relato de erro e as mensagens da ponte `postMessage` entre o iframe do mural e a página. Os mesmos schemas valem nas
 * ferramentas, nas rotas e na ponte.
 */

const pointer = z.string().max(1_000).describe('Caminho JSON Pointer (ex.: "/colunas/[id=enviada]/cards/-"; "" = raiz)')

export const muralPatchOpSchema = z.discriminatedUnion("op", [
    z.object({ op: z.literal("add"), path: pointer, value: z.unknown() }),
    z.object({ op: z.literal("replace"), path: pointer, value: z.unknown() }),
    z.object({ op: z.literal("test"), path: pointer, value: z.unknown() }),
    z.object({ op: z.literal("remove"), path: pointer }),
    z.object({ op: z.literal("move"), from: pointer, path: pointer }),
    z.object({ op: z.literal("copy"), from: pointer, path: pointer }),
])

export const muralOpsSchema = z.array(muralPatchOpSchema).min(1, "Informe ao menos uma operação").max(MURAL_MAX_OPS, `No máximo ${MURAL_MAX_OPS} operações por vez`)

export const muralNameSchema = z.string().trim().min(MURAL_NAME_MIN, `O nome do mural precisa de ao menos ${MURAL_NAME_MIN} caracteres`).max(MURAL_NAME_MAX, `O nome do mural tem no máximo ${MURAL_NAME_MAX} caracteres`)
export const muralDescriptionSchema = z.string().trim().max(MURAL_DESCRIPTION_MAX, `A descrição tem no máximo ${MURAL_DESCRIPTION_MAX} caracteres`)

/** Partes do layout (cada uma opcional: as omitidas ficam como estão). */
export const muralLayoutPartsSchema = z.object({
    html: z.string().optional(),
    css: z.string().optional(),
    js: z.string().optional(),
})
export type MuralLayoutInput = z.infer<typeof muralLayoutPartsSchema>
export type MuralLayout = { html: string; css: string; js: string }

/** Alteração dos dados pelo dono (rota da aba). */
export const muralDataUpdateSchema = z.object({ ops: muralOpsSchema, revisaoEsperada: z.number().int().min(0).optional() })
export type MuralDataUpdateInput = z.infer<typeof muralDataUpdateSchema>

/** Erro de JS do layout relatado pela aba (vindo do SDK). */
export const muralErrorReportSchema = z.object({
    kind: z.enum(["error", "unhandledrejection"]),
    message: z.string().trim().min(1).max(1_000),
    source: z.string().max(300).nullish(),
    line: z.number().int().min(0).nullish(),
    column: z.number().int().min(0).nullish(),
    stack: z.string().max(2_000).nullish(),
    layoutRevision: z.number().int().min(0),
})
export type MuralErrorReport = z.infer<typeof muralErrorReportSchema>

/** Mensagens do iframe para a página (todas levam o token daquele carregamento). */
export const muralBridgeMessageSchema = z.discriminatedUnion("type", [
    z.object({ type: z.literal("ready"), token: z.string() }),
    z.object({ type: z.literal("update"), token: z.string(), requestId: z.string().max(60), ops: muralOpsSchema }),
    z.object({ type: z.literal("resize"), token: z.string(), height: z.number().finite().min(0).max(100_000) }),
    z.object({
        type: z.literal("error"),
        token: z.string(),
        kind: z.enum(["error", "unhandledrejection"]),
        message: z.string().max(5_000),
        source: z.string().max(2_000).nullish(),
        line: z.number().nullish(),
        column: z.number().nullish(),
        stack: z.string().max(10_000).nullish(),
    }),
    z.object({ type: z.literal("open"), token: z.string(), url: z.string().max(4_000) }),
])
export type MuralBridgeMessage = z.infer<typeof muralBridgeMessageSchema>

/** Limites das partes conferidos com mensagem acionável (o servidor também confere o total). */
export function layoutPartTooLarge(layout: MuralLayout): string | null {
    for (const part of MURAL_LAYOUT_PARTS) {
        const length = layout[part].length
        const max = MURAL_LAYOUT_LIMITS[part]
        if (length > max)
            return `O ${part.toUpperCase()} do layout ficaria com ${length.toLocaleString("pt-BR")} caracteres (limite ${max.toLocaleString("pt-BR")}): simplifique, gere a repetição no JS a partir dos dados ou mova estilos para as classes do tema.`
    }
    return null
}
