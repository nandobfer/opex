import { MIN_COVERAGE, MIN_SAMPLE_COMPARE } from "@/features/observability/constants"
import { COVERAGE_HINTS } from "@/features/observability/logic/coverage"
import type { ComparisonRowDto, CoverageDto, GapDto } from "@/features/observability/types"
import { HOUR_MS, MIN_HOURS_ON_AIR, STABLE_DURATION_FACTOR, STABLE_ERROR_MARGIN } from "../constants"
import type { EvidenceCheckDto, EvidenceGapDto } from "../types"

/** Decide, sem IA, se há base para avaliar um alvo e o que falta. */

export interface CheckTarget {
    taskId: string | null
    code: string | null
    title: string
    hasProject: boolean
    publishedAt: string | null
    /** Horas em que a entrega esteve no ar dentro do período; `null` no épico. */
    hoursOnAir: number | null
    /** Operações confirmadas só para a entrega (no épico: as compartilhadas e as ainda não confirmadas). */
    operations: { operation: string; label: string }[]
    /** Operações confirmadas que também pertencem a outra entrega. */
    shared: string[]
    /** Sem leitura quando não havia o que consultar ou quando a fonte falhou. */
    rows: readonly ComparisonRowDto[] | null
    coverage: CoverageDto | null
    /** A fonte comprova que não houve medição alguma no recorte (ver `provesZero`). */
    zeroProven: boolean
    failure: string | null
    /** Medições exigidas por operação; ausente = o mínimo do Opex. */
    minSample?: number
    /** Operações da entrega medidas na entrega que originou a correção. */
    inherited?: number
}

const gap = (code: EvidenceGapDto["code"], message: string): EvidenceGapDto => ({ code, message })
/** Cobertura desconhecida ou sem coleta não comprova nada, nem falta de uso. */
export const covered = (coverage: CoverageDto | null) => coverage !== null && coverage.ratio !== null && coverage.ratio >= MIN_COVERAGE

/**
 * Zero medições só é falta de uso quando a coleta respondeu no recorte inteiro e a leitura não aponta lacuna. Uma cobertura
 * parcial, mesmo acima do mínimo para avaliar, ainda esconde trechos.
 */
export const provesZero = (coverage: CoverageDto | null, gaps: readonly GapDto[]) => coverage !== null && gaps.every(({ message }) => message === COVERAGE_HINTS.unused) && (coverage.state === "unused" || (coverage.state === "ok" && coverage.ratio === 1))

export function checkTarget(target: CheckTarget): EvidenceCheckDto {
    const missing: EvidenceGapDto[] = []
    const { hoursOnAir, minSample = MIN_SAMPLE_COMPARE, inherited = 0 } = target
    const rows = target.rows ?? []
    const count = rows.reduce((sum, { b }) => sum + b.count, 0)
    const result = (ready: boolean): EvidenceCheckDto => ({ taskId: target.taskId, code: target.code, title: target.title, ready, publishedAt: target.publishedAt, hoursOnAir, count, coverage: target.coverage, operations: target.operations, missing })

    if (!target.hasProject) missing.push(gap("project", "O repositório não está ligado a um projeto da Observabilidade."))
    if (target.taskId && !target.publishedAt) missing.push(gap("publication", "Ainda não há registro da entrega em produção."))
    else if (target.taskId && !hoursOnAir) missing.push(gap("time", "A entrega não esteve no ar por nenhuma hora inteira do período."))
    else if (target.taskId && (hoursOnAir ?? 0) < MIN_HOURS_ON_AIR) missing.push(gap("time", `A entrega está no ar há ${hoursOnAir} h dentro do período; são necessárias ${MIN_HOURS_ON_AIR} h.`))
    if (target.shared.length > 0) missing.push(gap("shared", `${target.shared.length === 1 ? "Uma operação é compartilhada" : `${target.shared.length} operações são compartilhadas`} com outra entrega: o sinal fica no épico.`))
    if (missing.some(({ code }) => code === "project" || code === "publication")) return result(false)
    if (target.operations.length === 0) {
        if (inherited > 0) missing.push(gap("link", "As operações desta correção são medidas na entrega original."))
        else missing.push(gap("link", target.taskId ? "Nenhuma operação confirmada só para esta entrega. Confirme os vínculos na nova análise." : "Nenhuma operação ligada às entregas escolhidas."))
        return result(false)
    }
    if (target.failure) {
        missing.push(gap("source", target.failure))
        return result(false)
    }
    if (!covered(target.coverage)) missing.push(gap("coverage", target.coverage?.ratio === null || !target.coverage ? "Não dá para saber se a coleta funcionou no período." : `A coleta cobriu ${Math.round(target.coverage.ratio * 100)}% do período; são necessários ${MIN_COVERAGE * 100}%.`))
    if (count === 0) missing.push(gap("usage", target.zeroProven ? "Nenhum uso das operações no período, com a coleta comprovada." : "Nenhuma medição recebida, e a coleta não comprova o período inteiro: pode ser falta de coleta, não falta de uso."))
    else if (!rows.some(({ b }) => b.count >= minSample)) missing.push(gap("sample", `Poucas medições: nenhuma operação chegou a ${minSample}.`))
    if (count > 0 && !rows.some(({ a, b }) => Math.min(a.attempts, b.attempts) >= MIN_SAMPLE_COMPARE)) missing.push(gap("reference", "Sem período anterior com medições suficientes para comparar."))

    const blocking = missing.some(({ code }) => code !== "reference" && code !== "shared")
    return result(!blocking)
}

/**
 * Prova de estabilidade: em todas as operações com amostra dos dois lados, o pior caso do intervalo de 95% da taxa de erro
 * fica dentro da margem e o tempo médio não subiu além do fator. Comparação inconclusiva não prova nada.
 */
export function provesStability(rows: readonly ComparisonRowDto[], coverage: { a: CoverageDto; b: CoverageDto }): { ok: boolean; reason: string } {
    if (!covered(coverage.a) || !covered(coverage.b)) return { ok: false, reason: "A coleta de um dos períodos está incompleta." }
    const used = rows.filter(({ b }) => b.count > 0)
    if (rows.some(({ a, b }) => b.count === 0 && a.count >= MIN_SAMPLE_COMPARE)) return { ok: false, reason: "Uma operação usada antes ficou sem medição no período." }
    const comparable = used.filter(({ a, b }) => Math.min(a.attempts, b.attempts) >= MIN_SAMPLE_COMPARE)
    if (comparable.length === 0) return { ok: false, reason: "Sem medições suficientes nos dois períodos para comparar." }
    if (comparable.length < used.length) return { ok: false, reason: "Parte das operações não tem medições suficientes para comparar." }
    if (comparable.some(({ verdict }) => verdict === "worse")) return { ok: false, reason: "Ao menos uma operação piorou." }
    if (comparable.some(({ errorRateInterval }) => !errorRateInterval || errorRateInterval.high > STABLE_ERROR_MARGIN)) return { ok: false, reason: "A diferença na taxa de erro ainda é inconclusiva." }
    if (comparable.some(({ a, b }) => a.averageMs !== null && b.averageMs !== null && b.averageMs > a.averageMs * STABLE_DURATION_FACTOR)) return { ok: false, reason: "O tempo médio de ao menos uma operação subiu." }
    return { ok: true, reason: "Taxa de erro e tempo médio sem piora em todas as operações comparadas." }
}

export interface Stretch {
    from: number
    to: number
}

const ceilHour = (at: number) => Math.ceil(at / HOUR_MS) * HOUR_MS
export const floorHour = (at: number) => Math.floor(at / HOUR_MS) * HOUR_MS

/** Trechos em que a entrega esteve no ar dentro do período. Os totais são por hora: só entram horas cheias. */
export function exposureIn(exposure: readonly { from: string; to: string }[], window: Stretch): Stretch[] {
    return exposure.flatMap(({ from, to }) => {
        const end = floorHour(Math.min(Date.parse(to), window.to))
        const start = Math.max(window.from, ceilHour(Date.parse(from)))
        return end > start ? [{ from: start, to: end }] : []
    })
}

export const hoursOf = (stretches: readonly Stretch[]) => Math.floor(stretches.reduce((sum, { from, to }) => sum + to - from, 0) / HOUR_MS)

/** As últimas `hours` horas no ar, pulando os intervalos em que a entrega saiu. */
export function lastHours(stretches: readonly Stretch[], hours: number): Stretch[] {
    let left = hours * HOUR_MS
    const kept: Stretch[] = []
    for (const { from, to } of [...stretches].reverse()) {
        if (left <= 0) break
        const start = Math.max(from, to - left)
        kept.unshift({ from: start, to })
        left -= to - start
    }
    return kept
}

/** Do primeiro ao último trecho. O que há no meio sai pelo filtro de tarefa da E05. */
export const spanOf = (stretches: readonly Stretch[]): Stretch | null => (stretches.length > 0 ? { from: stretches[0].from, to: stretches[stretches.length - 1].to } : null)

/**
 * Com o que comparar uma entrega: quem já estava no ar antes do período anterior é comparado com ele, no mesmo recorte; quem entrou
 * depois é comparado com o que havia antes da publicação. `duration` é o tempo no ar, sem os intervalos em que foi retirado.
 */
export function referenceOf(duration: number, window: Stretch & { previousFrom: number }, publishedAt: string): (Stretch & { exposed: boolean }) | null {
    const published = Date.parse(publishedAt)
    const exposed = published <= window.previousFrom
    const to = exposed ? window.from : Math.min(window.to, floorHour(published))
    const from = Math.max(window.previousFrom, floorHour(to - duration))
    return to > from ? { from, to, exposed } : null
}

/** Cobertura de vários trechos, ponderada pelo tempo. Um trecho incompleto impede dizer que o conjunto está completo. */
export function joinCoverage(parts: readonly { stretch: Stretch; coverage: CoverageDto }[]): CoverageDto | null {
    if (parts.length <= 1) return parts[0]?.coverage ?? null
    if (parts.some(({ coverage }) => coverage.ratio === null)) return { state: "unknown", ratio: null }
    const total = parts.reduce((sum, { stretch }) => sum + stretch.to - stretch.from, 0)
    const ratio = parts.reduce((sum, { stretch, coverage }) => sum + ((stretch.to - stretch.from) / total) * (coverage.ratio ?? 0), 0)
    const states = parts.map(({ coverage }) => coverage.state)
    if (states.every((state) => state === "unused")) return { state: "unused", ratio }
    return { state: states.every((state) => state === "ok" || state === "unused") ? "ok" : "partial", ratio }
}
