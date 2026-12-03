/**
 * Regras puras do status das páginas de formulário com seções (editor de ambiente, servidor dos ambientes):
 * quais seções têm alterações ou erros (a partir do `formState` do react-hook-form) e o texto ao lado do Salvar.
 */

/** Há algum valor marcado (alterado/com erro) dentro do objeto do react-hook-form? */
export function flagged(value: unknown): boolean {
    if (value === true) return true
    if (!value || typeof value !== "object") return false
    if ("message" in value && typeof (value as { message?: unknown }).message === "string") return true
    if ("type" in value && typeof (value as { type?: unknown }).type === "string") return true
    return Object.values(value as Record<string, unknown>).some(flagged)
}

/** Seções marcadas (na ordem da página) a partir do mapa campo raiz → seção. */
export function flaggedSections<S extends string>(tree: unknown, fieldSection: Partial<Record<string, S>>, order: readonly S[]): S[] {
    if (!tree || typeof tree !== "object") return []
    const found = new Set<S>()
    for (const [field, value] of Object.entries(tree as Record<string, unknown>)) {
        const section = fieldSection[field]
        if (section && flagged(value)) found.add(section)
    }
    return order.filter((section) => found.has(section))
}

/** "A", "A e B", "A, B e C". */
export function joinSectionLabels<S extends string>(sections: readonly S[], labels: Record<S, string>): string {
    const names = sections.map((section) => labels[section])
    return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} e ${names.at(-1)}`
}

export type FormStatus<S extends string> = { kind: "saved" } | { kind: "dirty"; text: string } | { kind: "error"; text: string; section: S }

/** Status ao lado do Salvar: erros primeiro, depois as alterações; sem nada, "Tudo salvo" (ou o texto do Novo). */
export function formStatus<S extends string>(input: { dirty: S[]; errors: S[]; creating: boolean; labels: Record<S, string>; creatingText: string }): FormStatus<S> {
    if (input.errors.length) return { kind: "error", text: input.errors.length === 1 ? `Erro em ${joinSectionLabels(input.errors, input.labels)}` : `${input.errors.length} seções com erro`, section: input.errors[0]! }
    if (input.dirty.length) return { kind: "dirty", text: `Alterações não salvas em ${joinSectionLabels(input.dirty, input.labels)}` }
    return input.creating ? { kind: "dirty", text: input.creatingText } : { kind: "saved" }
}
