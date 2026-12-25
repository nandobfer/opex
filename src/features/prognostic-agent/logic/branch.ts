/** Ramo da análise: a entrega escolhida e as que dependem dela no épico. Módulo puro. */

type Dependents = Record<string, readonly string[]>

/** A entrega e tudo o que depende dela, direta ou indiretamente; ciclos não travam. */
export function branchOf(taskId: string, dependents: Dependents): string[] {
    const found = new Set([taskId])
    for (const id of found) for (const next of dependents[id] ?? []) found.add(next)
    return [...found]
}

/** Marcar traz o ramo junto (só o que pode ser analisado); desmarcar tira apenas a própria entrega. */
export function toggleDelivery(selected: readonly string[], taskId: string, dependents: Dependents, selectable: ReadonlySet<string>): string[] {
    if (selected.includes(taskId)) return selected.filter((id) => id !== taskId)
    return [...new Set([...selected, ...branchOf(taskId, dependents).filter((id) => selectable.has(id))])]
}
