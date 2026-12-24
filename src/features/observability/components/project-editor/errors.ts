import { get, type FieldErrors } from "react-hook-form"
import type { ObservabilityProjectValues } from "../../project-schemas"

export type ProjectErrors = FieldErrors<ObservabilityProjectValues>

/** Mensagem do erro num caminho do formulário (`groups.0.total.metric`). */
export function errorAt(errors: ProjectErrors, path: string): string | undefined {
    const message: unknown = get(errors, `${path}.message`)
    return typeof message === "string" ? message : undefined
}
