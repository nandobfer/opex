/** Prazo e revezamento do trabalho de medição da execução (OPE-274): ele nunca segura a rotina nem fica preso no mesmo item. */

/** Espera `work` só até o prazo; a operação que não respondeu termina em segundo plano. `work` não pode lançar. */
export async function within(budgetMs: number, work: (until: number) => Promise<void>): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const limit = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, budgetMs)
    })
    await Promise.race([work(Date.now() + budgetMs), limit])
    clearTimeout(timer)
}

/** Quem nunca foi tentado vai primeiro; depois, quem foi há mais tempo. Marque antes de tentar: o que trava também cede a vez. */
export function createRotation() {
    const turns = new Map<string, number>()
    let turn = 0
    return {
        order: <T>(items: Iterable<T>, idOf: (item: T) => string): T[] => [...items].sort((a, b) => (turns.get(idOf(a)) ?? 0) - (turns.get(idOf(b)) ?? 0)),
        mark: (id: string) => void turns.set(id, ++turn),
        forget: (id: string) => void turns.delete(id),
    }
}
