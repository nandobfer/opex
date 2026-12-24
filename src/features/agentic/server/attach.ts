/**
 * Confirmação da reconexão (OPE-281), usada pela mesa, pelo refinamento e pelos forks (SOMENTE servidor).
 *
 * A sonda diz que há o que acompanhar, mas o OpenCode ainda pode sumir antes de o turno assumir a sessão. Quem
 * reconecta só considera a retomada feita quando a execução está sendo acompanhada, ou quando o resultado dela já foi lido.
 */

/** O OpenCode não respondeu à reconexão: nada se sabe da execução, que pode continuar na sessão. */
export class AttachUnavailableError extends Error {}

interface LaunchOptions {
    attach: boolean
    /** Corpo do turno. Na reconexão, chama `onAttached` quando passa a acompanhar ou quando o resultado já foi lido. */
    run: (onAttached: () => void) => Promise<unknown>
    /** Devolve o registro ao estado anterior quando a reconexão não se confirmou. */
    undo: () => Promise<void>
    /** Falha inesperada de um turno normal ou já confirmado. */
    onError: (error: unknown) => unknown
    onEnd: () => void
}

/** Roda o turno em segundo plano. A reconexão espera a confirmação e, sem ela, lança `AttachUnavailableError`. */
export async function launchInBackground({ attach, run, undo, onError, onEnd }: LaunchOptions): Promise<void> {
    let confirmed = !attach
    let confirm: () => void = () => undefined
    const attached = new Promise<void>((resolve) => {
        confirm = () => {
            confirmed = true
            resolve()
        }
    })
    const finished = run(confirm)
        .then(confirm, async (error: unknown) => {
            if (confirmed) {
                await onError(error)
                return
            }
            await undo()
            throw error instanceof AttachUnavailableError ? error : new AttachUnavailableError(error instanceof Error ? error.message : String(error))
        })
        .finally(onEnd)
    if (attach) await Promise.race([attached, finished])
    else void finished
}
