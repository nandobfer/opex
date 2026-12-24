import { z } from "zod"
import { DELIVERY_GUIDE_MAX_ITEMS } from "./constants"

const line = (max: number) =>
    z
        .string()
        .transform((value) => value.replace(/\s+/g, " ").trim())
        .pipe(z.string().min(1, "não pode ficar vazio").max(max, `passa de ${max} caracteres`))

/** Um item como o agente responde: `controls`, `closeIcon` e `route.file` servem só à conferência no servidor. */
export const rawGuideItemSchema = z.object({
    title: line(140),
    where: line(500),
    requirements: z.array(line(300)).max(8).nullish().transform((value) => value ?? []),
    steps: z.array(line(400)).min(1, "informe ao menos um passo").max(10),
    expected: line(500),
    controls: z.array(line(120)).max(15).nullish().transform((value) => value ?? []),
    route: z
        .object({ path: line(300), file: line(300) })
        .nullish()
        .transform((value) => value ?? null),
    closeIcon: z
        .array(z.object({ file: line(300), component: line(120) }))
        .max(6)
        .nullish()
        .transform((value) => (value?.length ? value : null)),
})
export type RawGuideItem = z.infer<typeof rawGuideItemSchema>

export const rawGuideSchema = z.object({ items: z.array(rawGuideItemSchema).min(1, "informe ao menos uma mudança").max(DELIVERY_GUIDE_MAX_ITEMS) })
