/** Mesa exibida nesta janela: decide se o aviso dela é preciso neste dispositivo (OPE-286). */

let viewed: string | null = null
const listeners = new Set<() => void>()

export const viewedWorkbench = (): string | null => viewed

function setViewed(id: string | null): void {
    viewed = id
    for (const listener of listeners) listener()
}

/** Marca a mesa como exibida; a função devolvida desfaz, sem apagar a marca de outra mesa. */
export function markViewedWorkbench(id: string): () => void {
    setViewed(id)
    return () => {
        if (viewed === id) setViewed(null)
    }
}

export function onViewedWorkbenchChange(listener: () => void): () => void {
    listeners.add(listener)
    return () => listeners.delete(listener)
}
