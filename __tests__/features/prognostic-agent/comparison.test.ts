import { describe, expect, it } from "vitest"

/** A correção funcionou? Comparação calculada pelo Opex, sem IA (OPE-279). */

import { baselineFromFact, compareMeasure, incomparable, joinOutcomes, measuredBy, type MeasureInput } from "@/features/prognostic-agent/logic/comparison"
import { lastHours } from "@/features/prognostic-agent/logic/precheck"
import type { LevelDto } from "@/features/prognostic-agent/types"
import { fact, finding } from "../../helpers/prognostic"

const level = (errors: number, change: Partial<LevelDto> = {}): LevelDto => ({
    count: 1_000,
    attempts: 1_000,
    errors,
    averageMs: 100,
    p50Ms: null,
    p95Ms: null,
    sampling: 1,
    coverage: { state: "ok", ratio: 1 },
    from: "2026-12-10T00:00:00.000Z",
    to: "2026-12-17T00:00:00.000Z",
    hours: 168,
    ...change,
})
const compare = (change: Partial<MeasureInput> = {}) => compareMeasure({ metric: "error_rate", before: level(5), problem: level(80), after: level(5), resolved: null, ...change })

describe("os cinco resultados", () => {
    it.each([
        ["resolved", "melhorou e voltou ao nível anterior", {}],
        ["partial", "melhorou sem voltar ao nível anterior", { after: level(40) }],
        ["regression", "piorou sobre o nível do achado", { after: level(200) }],
        ["inconclusive", "diferença não comprovada", { after: level(70) }],
    ] as const)("%s: %s", (result, _, change) => expect(compare(change).result).toBe(result))

    it("persistente exige prova de que não mudou, com amostra grande", () => {
        const big = (errors: number) => level(errors, { count: 100_000, attempts: 100_000 })
        expect(compare({ before: big(500), problem: big(8_000), after: big(8_000) }).result).toBe("persistent")
    })

    it("volta de algo já resolvido é regressão, mesmo abaixo do nível do achado", () => {
        expect(compare({ resolved: level(5), after: level(50) }).result).toBe("regression")
        expect(compare({ resolved: null, after: level(50) }).result).not.toBe("regression")
    })
})

describe("sem nível anterior", () => {
    it("a melhora é no máximo parcial", () => {
        expect(compare({ before: null })).toMatchObject({ result: "partial", reason: expect.stringContaining("não é conhecido") })
        // O período anterior já tinha o mesmo problema: não é o nível de antes dele.
        expect(compare({ before: level(80) }).result).toBe("partial")
    })
})

describe("períodos que não podem ser comparados são inconclusivos", () => {
    it.each([
        ["sem leitura", null],
        ["cobertura baixa", level(5, { coverage: { state: "ok", ratio: 0.5 } })],
        ["cobertura desconhecida", level(5, { coverage: { state: "unknown", ratio: null } })],
        ["amostragem diferente", level(5, { sampling: 0.1 })],
        ["volume muito maior", level(5, { count: 6_000, attempts: 6_000 })],
        ["poucas medições", level(0, { count: 20, attempts: 20 })],
        ["uma hora intensa contra uma semana", level(5, { hours: 1 })],
        ["tempo no ar desconhecido", level(5, { hours: null })],
        ["operação ausente", level(0, { count: 0, attempts: 0, averageMs: null })],
    ] as const)("%s", (_, after) => {
        const { result, reason } = compare({ after })
        expect(result).toBe("inconclusive")
        expect(reason).not.toBe("")
    })

    it("o motivo mostra os dois tempos no ar, e uma diferença pequena é aceita", () => {
        expect(incomparable(level(80), level(5, { hours: 1 }), "error_rate")).toBe("Tempos no ar diferentes: 168 h antes e 1 h depois da correção.")
        expect(incomparable(level(80), level(5, { hours: 160 }), "error_rate")).toBeNull()
    })

    it("a amostra exigida pelo acompanhamento vale para o período novo", () => {
        const after = level(5, { count: 400, attempts: 400 })
        expect(incomparable(level(80), after, "error_rate")).toBeNull()
        expect(incomparable(level(80), after, "error_rate", 500)).toContain("Poucas medições")
    })
})

it("tempo é comparado pela variação de 10%, com a ressalva", () => {
    const time = (averageMs: number | null) => level(0, { averageMs })
    const by = (before: number, problem: number, after: number | null) => compareMeasure({ metric: "average", before: time(before), problem: time(problem), after: time(after), resolved: null })
    expect(by(100, 300, 105)).toMatchObject({ result: "resolved", reason: expect.stringContaining("sem intervalo estatístico") })
    expect(by(100, 300, 200).result).toBe("partial")
    expect(by(100, 300, 310).result).toBe("persistent")
    expect(by(100, 300, 400).result).toBe("regression")
    expect(by(100, 300, null).result).toBe("inconclusive")
})

describe("achado com várias medições", () => {
    const item = (result: Parameters<typeof joinOutcomes>[0][number]["result"]) => ({ result, reason: `motivo ${result}`, label: result })

    it("regressão prevalece e resolvido exige todas", () => {
        expect(joinOutcomes([item("resolved"), item("regression")]).result).toBe("regression")
        expect(joinOutcomes([item("resolved"), item("resolved")]).result).toBe("resolved")
        expect(joinOutcomes([item("resolved"), item("inconclusive")]).result).toBe("partial")
        expect(joinOutcomes([item("persistent"), item("inconclusive")]).result).toBe("inconclusive")
        expect(joinOutcomes([item("persistent"), item("persistent")]).result).toBe("persistent")
        expect(joinOutcomes([]).result).toBe("inconclusive")
    })

    it("cita cada operação e métrica uma vez; ocorrência vale pela taxa de erro", () => {
        const facts = new Map([
            ["F1", fact()],
            ["F2", fact({ id: "F2", metric: "occurrences" })],
            ["F3", fact({ id: "F3", metric: "average" })],
            ["F4", fact({ id: "F4", operation: null })],
        ])
        expect(measuredBy(finding({ facts: ["F1", "F2", "F3", "F4", "F9"] }), facts).map(({ metric }) => metric)).toEqual(["error_rate", "average"])
    })
})

describe("últimas horas no ar", () => {
    const [H, stretches] = [3_600_000, [{ from: 0, to: 10 * 3_600_000 }, { from: 20 * 3_600_000, to: 25 * 3_600_000 }]]

    it("pula o intervalo em que a entrega saiu", () => {
        expect(lastHours(stretches, 8)).toEqual([{ from: 7 * H, to: 10 * H }, stretches[1]])
        expect(lastHours(stretches, 5)).toEqual([stretches[1]])
        expect(lastHours(stretches, 100)).toEqual(stretches)
    })
})

describe("análise antiga, sem linha de base guardada", () => {
    it("o fato citado dá o nível do achado, mas o anterior sem cobertura conhecida não prova a volta ao normal", () => {
        const base = baselineFromFact(fact(), "error_rate", 168)!
        expect(base.after).toMatchObject({ attempts: 1_000, errors: 80 })
        expect(compareMeasure({ metric: "error_rate", before: base.before, problem: base.after, after: level(5), resolved: null }).result).toBe("partial")
    })

    it("só reconstrói a métrica do próprio fato", () => expect(baselineFromFact(fact(), "average", 168)).toBeNull())
})
