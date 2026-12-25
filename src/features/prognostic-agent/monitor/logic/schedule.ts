import { DAY_MS, HOUR_MS, MAX_WINDOW_DAYS, WINDOW_PERIOD_DAYS, type WindowPeriod } from "../../constants"

/** Agenda do acompanhamento: quando reavaliar e que período olhar. */

const ceilHour = (at: number) => Math.ceil(at / HOUR_MS) * HOUR_MS
const floorHour = (at: number) => Math.floor(at / HOUR_MS) * HOUR_MS

export interface Publication {
    /** Primeira publicação ainda não reavaliada. */
    at: number
    /** Fim do período de observação. */
    dueAt: number
}

export const observationMs = (period: WindowPeriod) => WINDOW_PERIOD_DAYS[period] * DAY_MS

/**
 * A primeira publicação depois do último período analisado marca a reavaliação. As seguintes não a adiam: ficam para o próximo ciclo.
 * `after` é até onde as publicações já foram consideradas.
 */
export function publicationDue(publishedAt: readonly number[], after: number, observation: WindowPeriod): Publication | null {
    const at = publishedAt.filter((time) => time > after).sort((a, b) => a - b)[0]
    return at === undefined ? null : { at, dueAt: ceilHour(at) + observationMs(observation) }
}

/** Depois de uma publicação o período começa nela; no periódico, cobre o tempo de observação até agora. */
export function analysisWindow(now: number, observation: WindowPeriod, publication: Publication | null): { from: string; to: string } {
    const to = floorHour(now)
    const from = publication ? Math.max(ceilHour(publication.at), to - MAX_WINDOW_DAYS * DAY_MS) : to - observationMs(observation)
    return { from: new Date(from).toISOString(), to: new Date(to).toISOString() }
}

/**
 * Até onde as publicações estão avaliadas depois de uma análise: a que não teve o período de observação inteiro continua na fila. O
 * intervalo mínimo entra como folga, para duas publicações seguidas não pedirem duas análises.
 */
export const consideredUntil = (windowTo: number, observation: WindowPeriod, minIntervalHours: number) => Math.min(windowTo, windowTo - observationMs(observation) + minIntervalHours * HOUR_MS)

/** Chave da ocorrência: a mesma depois de uma queda, para o índice único impedir a segunda análise. */
export const occurrenceKey = (epicId: string, dueAt: number, revision: number) => `auto_${epicId}_${dueAt.toString(36)}_${revision}`
export const retryKey = (key: string) => `${key}_r`
/** A ocorrência decidida com outra configuração não vale mais; a nova tentativa segue a análise que ela repete. */
export const isCurrentAttempt = ({ key, retryOf }: { key: string; retryOf: string | null }, revision: number) => retryOf !== null || key.endsWith(`_${revision}`)
