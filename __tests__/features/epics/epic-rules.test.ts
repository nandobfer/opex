import { describe, expect, it } from "vitest"
import { dependencyIssueMessage, findCycle, topologicalOrder, validateDependencies } from "@/features/epics/dependency-graph"
import { matchesTaskCode, mergeDeliveryPrs, proofOf, type DeliveryPrFact } from "@/features/epics/delivery-proof"
import { epicProgress, type EpicChildState } from "@/features/epics/progress"

const edge = (blocked: string, blocker: string) => ({ blocked, blocker })

const child = (overrides: Partial<EpicChildState> = {}): EpicChildState => ({ concluded: false, delivered: false, archived: false, cancelled: false, blocked: false, active: false, ...overrides })

const pr = (overrides: Partial<DeliveryPrFact> = {}): DeliveryPrFact => ({
    repo: "dono/app",
    number: 10,
    url: "https://github.com/dono/app/pull/10",
    title: "[OPE-1] Entrega",
    state: "merged",
    baseRef: "main",
    mergeSha: "abc",
    mergedAt: "2026-12-20T10:00:00.000Z",
    via: "workbench",
    ...overrides,
})

const facts = (prs: DeliveryPrFact[], overrides: Partial<{ defaultBranch: string | null; checkedAt: string | null; error: string | null }> = {}) => ({ prs, defaultBranch: "main", checkedAt: "2026-12-21T10:00:00.000Z", error: null, ...overrides })

describe("dependências", () => {
    it("recusa autorreferência, duplicata e a raiz bloqueando a própria filha", () => {
        const epicOf = new Map([["a", "raiz"]])
        const codes = (added: ReturnType<typeof edge>[], existing: ReturnType<typeof edge>[] = []) => validateDependencies({ existing, added, epicOf }).map((issue) => issue.code)
        expect(codes([edge("a", "a")])).toEqual(["self"])
        expect(codes([edge("a", "b")], [edge("a", "b")])).toEqual(["duplicate"])
        expect(codes([edge("a", "raiz")])).toEqual(["root_blocks_child"])
        expect(codes([edge("raiz", "a")])).toEqual(["child_blocks_root"])
        expect(codes([edge("a", "b"), edge("b", "c")])).toEqual([])
    })

    it("mostra o caminho do ciclo indireto", () => {
        const existing = [edge("b", "a"), edge("c", "b")]
        expect(findCycle(existing, edge("a", "c"))).toEqual(["a", "c", "b", "a"])
        const [issue] = validateDependencies({ existing, added: [edge("a", "c")] })
        expect(dependencyIssueMessage(issue!, (node) => node.toUpperCase())).toBe("A dependência fecharia um ciclo: A → C → B → A")
    })

    it("detecta o ciclo formado só pelas dependências novas", () => {
        expect(validateDependencies({ existing: [], added: [edge("a", "b"), edge("b", "a")] }).map((issue) => issue.code)).toEqual(["cycle"])
    })

    it("ordena pré-requisitos antes e preserva o que sobra de um ciclo", () => {
        expect(topologicalOrder(["c", "b", "a"], [edge("c", "b"), edge("b", "a")])).toEqual(["a", "b", "c"])
        expect(topologicalOrder(["x", "y"], [edge("x", "y"), edge("y", "x")])).toEqual(["x", "y"])
    })
})

describe("prova de entrega", () => {
    it("só o merge na branch de destino comprova", () => {
        expect(proofOf(facts([pr()]), "main").delivered).toBe(true)
        expect(proofOf(facts([pr({ baseRef: "dev" })]), "main")).toMatchObject({ delivered: false, reason: "wrong_branch" })
        expect(proofOf(facts([pr({ state: "open" })]), "main")).toMatchObject({ delivered: false, reason: "open_pr" })
        expect(proofOf(facts([pr({ state: "closed" })]), "main")).toMatchObject({ delivered: false, reason: "no_pr" })
    })

    it("sem dados ou com erro continua bloqueada, mas um merge comprovado resiste ao erro", () => {
        expect(proofOf(null, "main")).toMatchObject({ delivered: false, reason: "no_data" })
        expect(proofOf(facts([], { error: "HTTP 502" }), "main")).toMatchObject({ delivered: false, reason: "check_error" })
        expect(proofOf(facts([pr()], { error: "HTTP 502" }), "main").delivered).toBe(true)
    })

    it("trocar a branch de destino reavalia a prova; sem central vale a branch padrão", () => {
        const merged = facts([pr({ baseRef: "dev" })], { defaultBranch: "dev" })
        expect(proofOf(merged, null).delivered).toBe(true)
        expect(proofOf(merged, "main").delivered).toBe(false)
    })

    it("o código no título precisa ser exato", () => {
        expect(matchesTaskCode("[OPE-27] Ajuste", "OPE-27")).toBe(true)
        expect(matchesTaskCode("[OPE-272] Ajuste", "OPE-27")).toBe(false)
        expect(matchesTaskCode("XOPE-27", "OPE-27")).toBe(false)
        expect(matchesTaskCode("Ajuste parecido", null)).toBe(false)
    })

    it("uma leitura parcial nunca apaga o merge já comprovado", () => {
        const [kept] = mergeDeliveryPrs([pr()], [pr({ state: "open", mergeSha: null })])
        expect(kept).toMatchObject({ state: "merged", mergeSha: "abc" })
    })
})

describe("progresso do épico", () => {
    it("épico vazio não tem percentual nem fica completo", () => {
        expect(epicProgress([])).toMatchObject({ total: 0, percent: null, complete: false })
    })

    it("conta por estado e deixa canceladas e arquivadas não concluídas de fora", () => {
        const progress = epicProgress([
            child({ concluded: true, delivered: true }),
            child({ concluded: true }),
            child({ blocked: true }),
            child({ active: true, blocked: true }),
            child(),
            child({ cancelled: true, concluded: true }),
            child({ archived: true }),
        ])
        expect(progress).toEqual({ total: 5, concluded: 2, delivered: 1, excluded: 2, active: 1, blocked: 1, available: 1, percent: 40, complete: false })
    })

    it("completa quando todas as que contam concluíram; só com canceladas, não", () => {
        expect(epicProgress([child({ concluded: true }), child({ cancelled: true })]).complete).toBe(true)
        expect(epicProgress([child({ cancelled: true, concluded: true })]).complete).toBe(false)
    })
})
