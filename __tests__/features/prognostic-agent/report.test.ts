import { describe, expect, it } from "vitest"
import { checkReport, extractJson, isUnusable, proposalFingerprint } from "@/features/prognostic-agent/logic/report"
import { delivery, fact, findingInput, proposalInput, reportText, T1, T2 } from "../../helpers/prognostic"

/** Validação do relatório: nada que o agente escreve vale sem um fato por trás (OPE-277). */

const scope = { deliveries: [delivery(), delivery({ taskId: T2, code: "OPE-2" })], facts: [fact(), fact({ id: "F2", key: "k2", taskId: null, operation: "tasks.save" }), fact({ id: "F3", key: "k3", denominator: 8, verdict: null, reference: null })] }
const run = (input: Parameters<typeof reportText>[0]) => checkReport(reportText(input), scope)
const only = (change: Parameters<typeof findingInput>[0]) => run({ findings: [findingInput(change)], proposals: [] })

describe("achados", () => {
    it("aceita o achado com fato, entrega e números citados", () => {
        const { report, proposals, problems } = run({})
        expect(problems).toEqual([])
        expect(report?.findings[0]).toMatchObject({ id: "A1", taskId: T1, code: "OPE-1", confidence: "high", facts: ["F1"], hypotheses: ["Consulta lenta no banco."] })
        expect(proposals[0]).toMatchObject({ taskId: T1, findings: ["A1"], type: "fix" })
    })

    it("recusa fato inexistente, entrega de fora, número inventado e achado sem fato", () => {
        for (const [change, text] of [
            [{ facts: ["F99"] }, "F99"],
            [{ delivery: "OPE-777" }, "OPE-777"],
            [{ statement: "A taxa de erro chegou a 37% no período." }, "37"],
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
        const { report } = run({ findings: [findingInput({ facts: ["F99"] }), findingInput()], proposals: [] })
        expect(report?.findings.map(({ id }) => id)).toEqual(["A2"])
        expect(report?.discarded.findings).toBe(1)
    })

    it("sinal que não pertence só à entrega é levado ao épico, com o ajuste visível", () => {
        const [found] = only({ facts: ["F2"] }).report!.findings
        expect(found).toMatchObject({ taskId: null, code: null })
        expect(found?.adjustments.join(" ")).toContain("Atribuído ao épico")
        expect(only({ delivery: "OPE-2" }).report?.findings[0]?.taskId).toBeNull()
    })

    it("amostra pequena limita a confiança", () => {
        expect(only({ facts: ["F3"] }).report?.findings[0]).toMatchObject({ confidence: "low" })
    })

    it("contrário e hipótese ficam separados do que os dados mostram", () => {
        const [found] = only({ counterEvidence: [{ text: "O uso não caiu.", facts: ["F2"] }] }).report!.findings
        expect(found).toMatchObject({ statement: "A taxa de erro subiu para 8% no período.", counterEvidence: [{ text: "O uso não caiu.", facts: ["F2"] }] })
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
