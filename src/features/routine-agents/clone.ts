import { z } from "zod"
import type { RoutineTrigger } from "./schemas"
import { routineNameKey } from "./slug"

/**
 * Clonar agente rotineiro (OPE-252, módulo PURO): nome enumerado, gatilhos do clone e o schema do diálogo
 * (o MESMO na API e no formulário).
 */

export const MAX_ROUTINE_NAME_LENGTH = 80
export const ROUTINE_NAME_TAKEN_MESSAGE = "Já existe um agente rotineiro com esse nome"
export const CLONE_NAME_PENDING_REASON = "Aguarde o nome do agente ser gerado"

/**
 * Nome do clone: o do original seguido do primeiro número livre ("Garimpeiro" → "Garimpeiro 2"). Se o
 * original já termina em número, a contagem parte dele ("Garimpeiro 2" → "Garimpeiro 3"). A unicidade
 * não diferencia maiúsculas nem acentos (`routineNameKey`); o total cabe em 80 caracteres.
 */
export function nextCloneName(name: string, takenKeys: ReadonlySet<string> | readonly string[]): string {
    const taken = takenKeys instanceof Set ? takenKeys : new Set(takenKeys)
    const trimmed = name.trim().replace(/\s+/g, " ")
    const match = /^(.*\S)\s+(\d+)$/.exec(trimmed)
    let base = match ? match[1]! : trimmed
    // BigInt: o sufixo pode passar de Number.MAX_SAFE_INTEGER dentro dos 80 caracteres (F5).
    let n = match ? BigInt(match[2]!) + BigInt(1) : BigInt(2)
    for (let guard = 0; guard < 10_000; guard++, n += BigInt(1)) {
        const suffix = ` ${n}`
        // F6: o sufixo não cabe junto de ao menos um caractere da base → o nome inteiro vira a base e a conta recomeça em 2.
        if (suffix.length >= MAX_ROUTINE_NAME_LENGTH && base !== trimmed) {
            base = trimmed
            n = BigInt(1)
            continue
        }
        const candidate = `${base.slice(0, MAX_ROUTINE_NAME_LENGTH - suffix.length).trimEnd()}${suffix}`
        if (!taken.has(routineNameKey(candidate))) return candidate
    }
    return `${base.slice(0, MAX_ROUTINE_NAME_LENGTH - 14).trimEnd()} ${Date.now()}`
}

/**
 * Clone (F1, OPE-252) ou importado em JSON (OPE-257) recém-criado: nasce pausado, mas aceita o disparo **manual** até o
 * dono mudar o status dele pela primeira vez (Retomar/Pausar/Arquivar zeram a marca). Agendados e webhook continuam
 * recusados pela pausa.
 */
export const isCloneManualHold = (agent: { status: string; clonedFrom?: { manualWhilePaused?: boolean } | null; importedFrom?: { manualWhilePaused?: boolean } | null }): boolean =>
    agent.status === "paused" && (agent.clonedFrom?.manualWhilePaused === true || agent.importedFrom?.manualWhilePaused === true)

/** Gatilhos agendados (os que o agendador dispara sozinho); o webhook é externo e o manual não é gatilho. */
export const isScheduledTrigger = (trigger: RoutineTrigger) => trigger.kind !== "webhook"

/** Cópia dos gatilhos do original; com `disableScheduled` (D1), os agendados nascem desligados. */
export function cloneTriggers(triggers: readonly RoutineTrigger[], { disableScheduled }: { disableScheduled: boolean }): RoutineTrigger[] {
    return triggers.map((trigger) => (disableScheduled && isScheduledTrigger(trigger) ? { ...trigger, enabled: false } : { ...trigger }))
}

/** Diálogo "Clonar": com `takenKeys` (tela), recusa na hora o nome já usado; a API confere no banco. */
export function routineCloneInputSchema(takenKeys?: ReadonlySet<string>) {
    const name = z
        .string()
        .trim()
        .min(2, "Nome com no mínimo 2 caracteres")
        .max(MAX_ROUTINE_NAME_LENGTH, `Nome com no máximo ${MAX_ROUTINE_NAME_LENGTH} caracteres`)
    return z.object({ name: takenKeys ? name.refine((value) => !takenKeys.has(routineNameKey(value)), ROUTINE_NAME_TAKEN_MESSAGE) : name })
}
export type RoutineCloneInput = z.infer<ReturnType<typeof routineCloneInputSchema>>

/** Nomes dos segredos esperados: os do original (clone, OPE-252) ou os listados no arquivo (importado, OPE-257). */
export const expectedSecretsOf = (agent: { clonedFrom?: { secretNames?: string[] } | null; importedFrom?: { secretNames?: string[] } | null }): string[] => [
    ...(agent.clonedFrom?.secretNames ?? []),
    ...(agent.importedFrom?.secretNames ?? []),
]

/**
 * Nomes de segredo a que o agente se refere: os cadastrados mais os esperados ainda pendentes, sem repetir (OPE-257). É o
 * que o Exportar leva em `secretNames`; o cadastro não deixa passar de `MAX_ROUTINE_SECRETS`, o mesmo teto do arquivo.
 */
export const referencedSecretNames = (registered: readonly string[], expected: readonly string[]): string[] => [...new Set([...registered, ...expected])].sort()

/** Segredos do original que ainda faltam no clone (só nomes; os valores nunca são copiados). */
export function missingCloneSecrets(expected: readonly string[], current: readonly string[]): string[] {
    const have = new Set(current)
    return expected.filter((name) => !have.has(name))
}
