import { DomainError } from "@/lib/api/route"

/**
 * Posse do id reservado para uma tarefa que ainda vai ser gravada (importação de issues). Quem perde a posse não grava
 * nem publica nada: o id é de quem a assumiu.
 */
export interface TaskClaim {
    /** Renova a posse. `false`: outro processo a assumiu. */
    renew: () => Promise<boolean>
    /** Depois de gravar e **antes** de publicar. `false`: a tarefa não pode ficar com este id. */
    complete: (code: string) => Promise<boolean>
}

export class TaskClaimLostError extends DomainError {
    constructor() {
        super(409, "Outra importação assumiu esta tarefa", "TASK_CLAIM_LOST")
    }
}

export async function assertClaim(claim: TaskClaim | undefined): Promise<void> {
    if (claim && !(await claim.renew())) throw new TaskClaimLostError()
}
