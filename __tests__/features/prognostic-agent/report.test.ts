import { describe, expect, it } from "vitest"
import { writtenMeasures } from "@/features/prognostic-agent/logic/numbers"
import { checkReport, extractJson, isUnusable, proposalFingerprint } from "@/features/prognostic-agent/logic/report"
import { delivery, fact, findingInput, proposalInput, reportText, T1, T2 } from "../../helpers/prognostic"

/** Validação do relatório: nada que o agente escreve vale sem um fato por trás (OPE-277). */

const scope = { deliveries: [delivery(), delivery({ taskId: T2, code: "OPE-2" })], facts: [fact(), fact({ id: "F2", key: "k2", taskId: null, operation: "tasks.save" }), fact({ id: "F3", key: "k3", denominator: 8, verdict: null, reference: null })] }
const run = (input: Parameters<typeof reportText>[0]) => checkReport(reportText(input), scope)
const cite = (id: string, reading: "value" | "up" | "down" = "up") => [{ id, reading }]
const only = (change: Parameters<typeof findingInput>[0]) => run({ findings: [findingInput(change)], proposals: [] })

describe("achados", () => {
    it("aceita o achado com fato e entrega; a frase com os valores é escrita pelo Opex", () => {
        const { report, proposals, problems } = run({})
        expect(problems).toEqual([])
        expect(report?.findings[0]).toMatchObject({ id: "A1", taskId: T1, code: "OPE-1", confidence: "high", facts: ["F1"], hypotheses: ["Consulta lenta no banco."] })
        expect(report?.findings[0]?.statements).toEqual([expect.stringMatching(/^Taxa de erro: Abrir a lista: subiu para 8%.*0,5%.*piorou além do que o acaso explica\.$/)])
        expect(proposals[0]).toMatchObject({ taskId: T1, findings: ["A1"], type: "fix" })
    })

    it("recusa fato inexistente, entrega de fora, medida no texto e achado sem fato", () => {
        for (const [change, text] of [
            [{ facts: cite("F99") }, "F99"],
            [{ delivery: "OPE-777" }, "OPE-777"],
            [{ impact: "Cerca de 92% das operações falharam." }, "92%"],
            [{ title: "A maioria das operações falha" }, "maioria"],
            [{ hypotheses: ["Cerca de 450 pessoas afetadas."] }, "450"],
            [{ facts: [] }, "fato"],
        ] as const) {
            const result = only(change as never)
            expect(result.problems.join(" ")).toContain(text)
            expect(result.report).toMatchObject({ findings: [], discarded: { findings: 1 } })
            expect(isUnusable(result)).toBe(true)
        }
    })

    it("um achado ruim não derruba o bom, e o recusado é contado", () => {
        const { report } = run({ findings: [findingInput({ facts: cite("F99") }), findingInput()], proposals: [] })
        expect(report?.findings.map(({ id }) => id)).toEqual(["A2"])
        expect(report?.discarded.findings).toBe(1)
    })

    it("sinal que não pertence só à entrega é levado ao épico, com o ajuste visível", () => {
        const [found] = only({ facts: cite("F2") }).report!.findings
        expect(found).toMatchObject({ taskId: null, code: null })
        expect(found?.adjustments.join(" ")).toContain("Atribuído ao épico")
        // Um fato da entrega não carrega os outros junto.
        expect(only({ facts: [...cite("F1"), ...cite("F2")] }).report?.findings[0]?.taskId).toBeNull()
        expect(only({ delivery: "OPE-2" }).report?.findings[0]?.taskId).toBeNull()
    })

    it("amostra pequena limita a confiança", () => {
        expect(only({ facts: cite("F3", "value") }).report?.findings[0]).toMatchObject({ confidence: "low" })
    })

    it("contrário e hipótese ficam separados do que os dados mostram", () => {
        const [found] = only({ counterEvidence: [{ text: "O uso não caiu.", facts: ["F2"] }] }).report!.findings
        expect(found).toMatchObject({ facts: ["F1"], hypotheses: ["Consulta lenta no banco."], counterEvidence: [{ text: "O uso não caiu.", facts: ["F2"] }] })
    })
})

describe("leitura dos fatos", () => {
    const better = fact({ id: "F4", key: "k4", value: 0.005, verdict: "better", reference: { ...fact().reference!, value: 0.08 } })
    const usage = fact({ id: "F5", key: "k5", metric: "usage", label: "Uso: Abrir a lista", value: 1_000, unit: "medições", denominator: null, verdict: null, reference: { ...fact().reference!, value: 1_000 } })
    const unmeasured = fact({ ...usage, id: "F6", key: "k6", value: null })
    const read = (change: Parameters<typeof findingInput>[0]) => checkReport(reportText({ findings: [findingInput(change)], proposals: [] }), { ...scope, facts: [...scope.facts, better, usage, unmeasured] })

    it.each([
        ["direção invertida", { facts: cite("F1", "down") }, "o fato F1 não mostra que desceu: ele mostra que subiu"],
        ["direção sem referência", { facts: cite("F3") }, "a leitura é `value`"],
        ["direção sem mudança", { category: "usage" as const, facts: cite("F5") }, "a leitura é `value`"],
        ["melhora como problema", { facts: cite("F4", "down") }, "não sustentam um problema"],
        ["melhora citada só pelo valor", { facts: cite("F4", "value") }, "não sustentam um problema"],
        ["categoria que o fato não mede", { category: "performance" as const }, "nenhum fato citado mede desempenho"],
        ["título contra o fato", { title: "A taxa de erro caiu" }, "afirma uma mudança"],
        ["fato sem medição pelo valor", { category: "usage" as const, facts: cite("F6", "value") }, "o fato F6 não tem medição"],
        ["fato sem medição como queda", { category: "usage" as const, facts: [...cite("F1"), ...cite("F6", "down")] }, "o fato F6 não tem medição"],
        ["evidência contrária contra o fato", { counterEvidence: [{ text: "Os erros caíram.", facts: ["F1"] }] }, "evidência contrária"],
    ])("recusa %s", (_name, change, problem) => {
        const result = read(change)
        expect(result.problems.join(" ").toLowerCase()).toContain(problem.toLowerCase())
        expect(result.report?.findings).toEqual([])
    })

    it("medida entre crases é recusada no título, no impacto e no resumo", () => {
        for (const change of [{ title: "Falha em `92%` das aberturas" }, { impact: "Afeta `92%` das operações." }, { impact: "Afeta **92**% das operações." }]) {
            const result = read({ facts: cite("F1", "value"), ...change })
            expect(result.problems.join(" ")).toContain("92%")
            expect(result.report?.findings).toEqual([])
        }
        const { report, problems } = run({ summary: "Falhas em `92%` das operações." })
        expect(report?.summary).not.toContain("92")
        expect(problems.join(" ")).toContain("92%")
    })

    it("só formatos reconhecidos escapam da conferência", () => {
        expect(writtenMeasures("`tasks.list.read` da OPE-277 na 1.2.0, em 24/12 às 10h30, pelo p95 e `useItems2`")).toEqual([])
        expect(writtenMeasures("1.234.567 falhas")).toEqual(["1.234.567"])
        expect(writtenMeasures("9/10 falharam")).toEqual(["9", "10"])
    })

    it("o valor sozinho não afirma mudança", () => {
        const [found] = read({ facts: cite("F1", "value") }).report!.findings
        expect(found?.statements[0]).toMatch(/^Taxa de erro: Abrir a lista: 8%/)
        expect(found?.statements[0]).not.toContain("subiu")
    })

    it("o resumo não afirma mudança que os achados não mostram", () => {
        const { report, problems } = run({ summary: "A taxa de erro caiu." })
        expect(report?.summary).toContain("1 problema")
        expect(problems.join(" ")).toContain("Resumo")
    })
})

describe("propostas e resumo", () => {
    it("proposta sem achado válido sai; repetida entra uma vez", () => {
        const { proposals, report } = run({ proposals: [proposalInput(), proposalInput({ title: "corrigir a FALHA da lista!" }), proposalInput({ title: "Outra", findings: [7] })] })
        expect(proposals).toHaveLength(1)
        expect(report?.discarded.proposals).toBe(1)
    })

    it("a meta do resultado esperado não precisa ser uma medição", () => expect(run({ proposals: [proposalInput({ expectedResult: "Taxa abaixo de 1%." })] }).proposals).toHaveLength(1))

    it("a identidade ignora acento, caixa e pontuação, mas separa alvos", () => {
        const print = (title: string, taskId: string | null = T1) => proposalFingerprint({ type: "fix", taskId, title })
        expect(print("Correção da Lista!")).toBe(print("correcao da lista"))
        expect(print("x")).not.toBe(print("x", null))
    })

    it("resumo com número sem base é trocado pelo do Opex", () => {
        const { report, problems } = run({ summary: "Foram 9.999 falhas." })
        expect(report?.summary).toBe("A análise registrou 1 problema e 0 oportunidades. Os detalhes estão nos achados.")
        expect(problems.join(" ")).toContain("Resumo")
    })

    it("relatório sem achados é válido", () => expect(isUnusable(run({ summary: "Nada a apontar.", findings: [], proposals: [] }))).toBe(false))
})

describe("leitura da resposta", () => {
    it("acha o JSON em bloco de código ou no meio do texto", () => {
        expect(extractJson('Segue:\n```json\n{"a":1}\n```')).toEqual({ a: 1 })
        expect(extractJson('Aqui está {"a":1} pronto')).toEqual({ a: 1 })
    })
    it("texto livre não vira relatório", () => {
        const result = checkReport("Tudo certo por aqui.", scope)
        expect(result.report).toBeNull()
        expect(isUnusable(result)).toBe(true)
    })
})
