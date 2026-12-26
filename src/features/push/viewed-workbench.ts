/** Mesa exibida nesta janela: o service worker pergunta antes de mostrar o aviso (OPE-286). */

let viewed: string | null = null

export const viewedWorkbench = (): string | null => viewed

/** Marca a mesa como exibida; a função devolvida desfaz, sem apagar a marca de outra mesa. */
export function markViewedWorkbench(id: string): () => void {
    viewed = id
    return () => {
        if (viewed === id) viewed = null
    }
}
