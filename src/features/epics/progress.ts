/** Progresso do épico, calculado só pelas tarefas filhas (módulo puro). A raiz nunca entra na conta. */

export interface EpicChildState {
    /** Na coluna de conclusão do projeto dela. */
    concluded: boolean
    /** PR mergeado na branch de destino. */
    delivered: boolean
    archived: boolean
    /** Issue fechada como "não planejada". */
    cancelled: boolean
    /** Alguma dependência ainda impede o início. */
    blocked: boolean
    /** Mesa aberta (não concluída). */
    active: boolean
}

export interface EpicProgress {
    /** Filhas que contam no progresso. */
    total: number
    concluded: number
    /** Concluídas ou não, com merge comprovado. */
    delivered: number
    /** Fora do total: canceladas ou arquivadas sem concluir. */
    excluded: number
    active: number
    blocked: number
    available: number
    /** 0–100; `null` no épico sem filhas que contam. */
    percent: number | null
    /** Todas as filhas que contam concluíram (nunca no épico vazio). */
    complete: boolean
}

/**
 * Cancelada, ou arquivada sem concluir: sai do total e aparece à parte. A issue fechada como "não planejada" leva a
 * tarefa à coluna de conclusão, então a coluna sozinha não a faz contar: só o merge comprovado.
 */
export const countsInProgress = (child: Pick<EpicChildState, "concluded" | "delivered" | "archived" | "cancelled">) => (child.cancelled ? child.delivered : child.concluded || !child.archived)

/** Pode começar agora: conta no progresso, está aberta, sem mesa e sem pré-requisito pendente. */
export const isAvailable = (child: EpicChildState) => countsInProgress(child) && !child.concluded && !child.active && !child.blocked

export function epicProgress(children: readonly EpicChildState[]): EpicProgress {
    const counted = children.filter(countsInProgress)
    const concluded = counted.filter((child) => child.concluded).length
    const open = counted.filter((child) => !child.concluded)
    const active = open.filter((child) => child.active).length
    const blocked = open.filter((child) => !child.active && child.blocked).length
    return {
        total: counted.length,
        concluded,
        delivered: counted.filter((child) => child.delivered).length,
        excluded: children.length - counted.length,
        active,
        blocked,
        available: open.length - active - blocked,
        percent: counted.length ? Math.floor((concluded / counted.length) * 100) : null,
        complete: counted.length > 0 && concluded === counted.length,
    }
}
