import { describe, expect, it } from "vitest"

/** Avisos do acompanhamento e identidade dos achados (OPE-279): nada se repete por causa do texto. */

import { newNotices, noticesOf, type NoticeInput } from "@/features/prognostic-agent/monitor/logic/notices"
import { findingSignal, proposalSignal } from "@/features/prognostic-agent/logic/signals"
import type { FindingComparisonDto } from "@/features/prognostic-agent/types"
import { fact, finding } from "../../helpers/prognostic"

const facts = new Map([["F1", fact()]])
const comparison = (change: Partial<FindingComparisonDto> = {}): FindingComparisonDto => ({ key: "r1:A1", signal: findingSignal(finding(), facts), runId: "r1", findingId: "A1", title: "Erros ao abrir a lista", severity: "high", taskId: null, code: "OPE-1", corrections: [], window: null, releases: [], result: "regression", reason: "", measures: [], ...change })
const notices = (change: Partial<NoticeInput> = {}) => noticesOf({ epicId: "e1", runId: "r2", findings: [], comparisons: [], facts, minimum: "high", ...change })

describe("avisos", () => {
    it("regressão avisa em qualquer gravidade; persistente respeita a mínima", () => {
        expect(notices({ comparisons: [comparison({ severity: "low" })] })).toMatchObject([{ kind: "regression", runId: "r2", findingId: "A1" }])
        expect(notices({ comparisons: [comparison({ severity: "low", result: "persistent" })] })).toEqual([])
        expect(notices({ comparisons: [comparison({ result: "persistent" })] })).toMatchObject([{ kind: "persistent" }])
        expect(notices({ comparisons: [comparison({ result: "resolved" }), comparison({ result: "inconclusive" })] })).toEqual([])
    })

    it("o achado do mesmo sinal não vira um segundo aviso", () => {
        expect(notices({ findings: [finding()], comparisons: [comparison()] })).toHaveLength(1)
        expect(notices({ findings: [finding()] })).toMatchObject([{ kind: "finding" }])
    })

    it("a mesma situação não é avisada de novo; gravidade maior é", () => {
        const first = notices({ findings: [finding()] })
        expect(newNotices(notices({ runId: "r3", findings: [finding({ title: "Outro texto" })] }), first)).toEqual([])
        expect(newNotices(notices({ findings: [finding({ severity: "critical" })] }), first)).toHaveLength(1)
        expect(newNotices([...first, ...first], [])).toHaveLength(1)
    })
})

describe("sinal", () => {
    it("proposta com outro título sobre a mesma operação é a mesma", () => {
        const draft = { taskId: "t1", type: "fix" as const, findings: ["A1"] }
        const signal = proposalSignal(draft, [finding()], facts)
        expect(signal).toBe(proposalSignal(draft, [finding({ title: "Reescrito" })], facts))
        expect(signal).not.toBe(proposalSignal({ ...draft, taskId: "t2" }, [finding()], facts))
        // Sem operação citada, só o título identifica.
        expect(proposalSignal(draft, [finding({ facts: [] })], facts)).toBeNull()
    })
})
