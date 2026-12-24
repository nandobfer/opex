import { MIN_COVERAGE, MIN_SAMPLE_COMPARE } from "@/features/observability/constants"
import type { ComparisonRowDto, CoverageDto } from "@/features/observability/types"
import { HOUR_MS, MIN_HOURS_ON_AIR, STABLE_DURATION_FACTOR, STABLE_ERROR_MARGIN } from "../constants"
import type { EvidenceCheckDto, EvidenceGapDto } from "../types"

/** Decide, sem IA, se há base para avaliar um alvo e o que falta. */

export interface CheckTarget {
    taskId: string | null
    code: string | null
    title: string
    hasProject: boolean
    publishedAt: string | null
    /** Fim da janela da análise. */
    windowTo: number
    /** Operações confirmadas só para a entrega (no épico: as compartilhadas e as ainda não confirmadas). */
    operations: { operation: string; label: string }[]
    /** Operações confirmadas que também pertencem a outra entrega. */
    shared: string[]
    /** Sem leitura quando não havia o que consultar ou quando a fonte falhou. */
    rows: readonly ComparisonRowDto[] | null
    coverage: CoverageDto | null
    failure: string | null
}

const gap = (code: EvidenceGapDto["code"], message: string): EvidenceGapDto => ({ code, message })
/** Cobertura desconhecida ou sem coleta não comprova nada, nem falta de uso. */
export const covered = (coverage: CoverageDto | null) => coverage !== null && coverage.ratio !== null && coverage.ratio >= MIN_COVERAGE

export function checkTarget(target: CheckTarget): EvidenceCheckDto {
    const missing: EvidenceGapDto[] = []
    const hoursOnAir = target.publishedAt ? Math.max(0, Math.floor((target.windowTo - Date.parse(target.publishedAt)) / HOUR_MS)) : null
    const rows = target.rows ?? []
    const count = rows.reduce((sum, { b }) => sum + b.count, 0)
    const result = (ready: boolean): EvidenceCheckDto => ({ taskId: target.taskId, code: target.code, title: target.title, ready, publishedAt: target.publishedAt, hoursOnAir, count, coverage: target.coverage, operations: target.operations, missing })

    if (!target.hasProject) missing.push(gap("project", "O repositório não está ligado a um projeto da Observabilidade."))
    if (target.taskId && !target.publishedAt) missing.push(gap("publication", "Ainda não há registro da entrega em produção."))
    else if (target.taskId && (hoursOnAir ?? 0) < MIN_HOURS_ON_AIR) missing.push(gap("time", `A entrega está no ar há ${hoursOnAir} h dentro do período; são necessárias ${MIN_HOURS_ON_AIR} h.`))
    if (target.shared.length > 0) missing.push(gap("shared", `${target.shared.length === 1 ? "Uma operação é compartilhada" : `${target.shared.length} operações são compartilhadas`} com outra entrega: o sinal fica no épico.`))
    if (missing.some(({ code }) => code === "project" || code === "publication")) return result(false)
    if (target.operations.length === 0) {
        missing.push(gap("link", target.taskId ? "Nenhuma operação confirmada só para esta entrega. Confirme os vínculos na nova análise." : "Nenhuma operação ligada às entregas escolhidas."))
        return result(false)
    }
    if (target.failure) {
        missing.push(gap("source", target.failure))
        return result(false)
    }
    if (!covered(target.coverage)) missing.push(gap("coverage", target.coverage?.ratio === null || !target.coverage ? "Não dá para saber se a coleta funcionou no período." : `A coleta cobriu ${Math.round(target.coverage.ratio * 100)}% do período; são necessários ${MIN_COVERAGE * 100}%.`))
    if (count === 0) missing.push(gap("usage", covered(target.coverage) ? "Ninguém usou as operações da entrega no período." : "Nenhuma medição recebida; pode ser falta de coleta, não falta de uso."))
    else if (!rows.some(({ b }) => b.count >= MIN_SAMPLE_COMPARE)) missing.push(gap("sample", `Poucas medições: nenhuma operação chegou a ${MIN_SAMPLE_COMPARE}.`))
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
    const comparable = used.filter(({ a, b }) => Math.min(a.attempts, b.attempts) >= MIN_SAMPLE_COMPARE)
    if (comparable.length === 0) return { ok: false, reason: "Sem medições suficientes nos dois períodos para comparar." }
    if (comparable.length < used.length) return { ok: false, reason: "Parte das operações não tem medições suficientes para comparar." }
    if (comparable.some(({ verdict }) => verdict === "worse")) return { ok: false, reason: "Ao menos uma operação piorou." }
    if (comparable.some(({ errorRateInterval }) => !errorRateInterval || errorRateInterval.high > STABLE_ERROR_MARGIN)) return { ok: false, reason: "A diferença na taxa de erro ainda é inconclusiva." }
    if (comparable.some(({ a, b }) => a.averageMs !== null && b.averageMs !== null && b.averageMs > a.averageMs * STABLE_DURATION_FACTOR)) return { ok: false, reason: "O tempo médio de ao menos uma operação subiu." }
    return { ok: true, reason: "Taxa de erro e tempo médio sem piora em todas as operações comparadas." }
}

/** Janela em que a entrega é medida: começa na hora cheia depois da publicação, quando ela aconteceu dentro do período. */
export function deliveryWindow(window: { from: number; to: number }, publishedAt: string): { from: number; to: number } {
    const published = Math.ceil(Date.parse(publishedAt) / HOUR_MS) * HOUR_MS
    return { from: Math.max(window.from, published), to: window.to }
}
