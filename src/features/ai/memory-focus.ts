import { redactSecretText } from "@/lib/secrets/redact-text"
import type { MemoryConsumer } from "./agents"

/**
 * Foco do contexto das memórias por turno (OPE-117; módulo PURO). O Engramind 0.11.0 recebe em
 * `GET /v1/context?focus=` o texto da tarefa ou da conversa e põe antes, dentro de cada prioridade de
 * canal, as memórias relevantes. Aqui só se monta o texto: as partes de cada consumidor na ordem que
 * importa, segredos removidos **antes** do corte e o limite do contrato (2.000 caracteres depois de
 * juntar os espaços). Vazio = sem foco. O texto nunca vai para log, cache nem evento.
 */

export const MEMORY_FOCUS_MAX = 2000

/** Remove segredos de um texto livre (o nome da variável de `KEY=valor` fica; o valor sai). */
export const redactFocusText = redactSecretText

const normalize = (text: string) => text.replace(/\s+/g, " ").trim()

/** Junta as partes (na ordem), remove segredos, normaliza os espaços e corta no limite; `undefined` = sem foco. */
export function composeFocus(parts: readonly (string | null | undefined)[], max = MEMORY_FOCUS_MAX): string | undefined {
    const joined = normalize(redactFocusText(parts.filter((part): part is string => typeof part === "string" && part.trim().length > 0).join("\n")))
    if (!joined) return undefined
    if (joined.length <= max) return joined
    return joined.slice(0, max).trimEnd()
}

export type MemoryFocusInput =
    /** Agente Opex/Maddox (dono ou portal) e Arquiteto: o pedido do turno. */
    | { kind: "message"; text: string | null | undefined }
    /** Agente desenvolvedor: título e etapa/mesa primeiro, descrição no restante. */
    | { kind: "task"; code?: string | null; title?: string | null; stage?: string | null; workbench?: string | null; description?: string | null }
    /** Agente Adversário: tarefa, veredito e diff (nessa ordem). */
    | { kind: "review"; task?: string | null; verdict?: string | null; diff?: string | null }

/** Foco de um turno de um consumidor (o consumidor só documenta a origem; a forma vem do `kind`). */
export function buildMemoryFocus(_consumer: MemoryConsumer, input: MemoryFocusInput): string | undefined {
    switch (input.kind) {
        case "message":
            return composeFocus([input.text])
        case "task": {
            const head = [input.code, input.title].filter(Boolean).join(" ")
            const where = [input.stage ? `Etapa: ${input.stage}` : null, input.workbench ? `Mesa: ${input.workbench}` : null].filter(Boolean).join(" · ")
            return composeFocus([head, where, input.description])
        }
        case "review":
            return composeFocus([input.task, input.verdict, input.diff])
    }
}
