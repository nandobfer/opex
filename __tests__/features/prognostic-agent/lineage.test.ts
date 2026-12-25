import { describe, expect, it } from "vitest"

/** Linhagem: a entrega e as correções nascidas dela contam como uma só (OPE-279). */

import { lastPublication, lineageOf, ownerIn } from "@/features/prognostic-agent/logic/lineage"

const link = (taskId: string, originId: string | null) => ({ taskId, originId })

describe("linhagem das correções", () => {
    it("correção da correção volta à entrega original", () => {
        const lineage = lineageOf([link("fix1", "entrega"), link("fix2", "fix1"), link("nova", null)])
        expect([...lineage]).toEqual([["fix1", "entrega"], ["fix2", "entrega"]])
    })

    it("vínculo circular não prende a leitura", () => expect(lineageOf([link("a", "b"), link("b", "a")]).size).toBe(2))

    it("a operação é medida pela origem só quando ela está na análise", () => {
        const lineage = lineageOf([link("fix1", "entrega")])
        expect(ownerIn(lineage, "fix1", new Set(["entrega", "fix1"]))).toBe("entrega")
        expect(ownerIn(lineage, "fix1", new Set(["fix1"]))).toBe("fix1")
        expect(ownerIn(lineage, "outra", new Set(["entrega"]))).toBe("outra")
    })

    it("a publicação da correção reabre a avaliação da entrega, sem afetar outras", () => {
        const lineage = lineageOf([link("fix1", "entrega")])
        const publications = new Map([["entrega", "2026-12-01T00:00:00.000Z"], ["fix1", "2026-12-10T00:00:00.000Z"], ["outra", "2026-12-20T00:00:00.000Z"]])
        expect(lastPublication("entrega", publications, lineage)).toBe("2026-12-10T00:00:00.000Z")
        expect(lastPublication("fix1", publications, lineage)).toBe("2026-12-10T00:00:00.000Z")
        expect(lastPublication("sem", publications, lineage)).toBeNull()
    })
})
