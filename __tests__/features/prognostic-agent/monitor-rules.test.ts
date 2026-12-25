import { describe, expect, it } from "vitest"

/** Regras do acompanhamento contínuo (OPE-279): agenda, espera, orçamento e estado, com relógio fixo. */

import { analysisWindow, consideredUntil, occurrenceKey, publicationDue } from "@/features/prognostic-agent/monitor/logic/schedule"
import { billingWait, endsRetry, evidenceWait, noChangeWait, quotaReset, scheduleWait, spendingWait, type ScheduleFacts, type SpendingFacts } from "@/features/prognostic-agent/monitor/logic/decision"
import { budgetProblem, budgetWait, monthStart, spendOf, type RunSpend } from "@/features/prognostic-agent/monitor/logic/budget"
import { identityText, kindOf, type BillingAccount } from "@/features/prognostic-agent/monitor/logic/billing"
import { monitorState } from "@/features/prognostic-agent/monitor/logic/state"
import { check, DAY, HOUR } from "../../helpers/prognostic"

const NOW = Date.parse("2026-12-25T15:20:00.000Z")
const at = (iso: string) => Date.parse(iso)

describe("agenda", () => {
    it("a primeira publicação marca a reavaliação e as seguintes não a adiam", () => {
        const first = at("2026-12-20T10:15:00.000Z")
        const due = publicationDue([first + 2 * DAY, first, first - DAY], first - HOUR, "7d")
        expect(due).toEqual({ at: first, dueAt: at("2026-12-27T11:00:00.000Z") })
        expect(publicationDue([first], first, "7d")).toBeNull()
    })

    it("depois da publicação o período começa nela; no periódico cobre a observação", () => {
        const publication = { at: at("2026-12-18T10:15:00.000Z"), dueAt: NOW }
        expect(analysisWindow(NOW, "7d", publication)).toEqual({ from: "2026-12-18T11:00:00.000Z", to: "2026-12-25T15:00:00.000Z" })
        expect(analysisWindow(NOW, "7d", null)).toEqual({ from: "2026-12-18T15:00:00.000Z", to: "2026-12-25T15:00:00.000Z" })
    })

    it("publicação sem a observação inteira continua na fila depois da análise", () => {
        const until = consideredUntil(NOW, "7d", 24)
        expect(until).toBe(NOW - 6 * DAY)
        expect(publicationDue([NOW - DAY], until, "7d")).not.toBeNull()
    })

    it("a ocorrência tem sempre a mesma chave, que muda com a configuração", () => {
        expect(occurrenceKey("e1", NOW, 1)).toBe(occurrenceKey("e1", NOW, 1))
        expect(occurrenceKey("e1", NOW, 1)).not.toBe(occurrenceKey("e1", NOW, 2))
    })
})

describe("esperas da agenda", () => {
    const facts = (change: Partial<ScheduleFacts> = {}): ScheduleFacts => ({ now: NOW, minIntervalHours: 24, lastRunAt: NOW - 2 * DAY, running: false, slotTaken: false, ...change })

    it("sem impedimento, segue", () => expect(scheduleWait(facts())).toBeNull())

    it("sem dado novo, tenta de novo em 6 h", () => expect(noChangeWait(NOW)).toMatchObject({ reason: "no_change", nextAt: NOW + 6 * HOUR }))

    it.each([
        ["running", { running: true }, NOW + 5 * 60_000],
        ["interval", { lastRunAt: NOW - HOUR }, NOW + 23 * HOUR],
        ["slots", { slotTaken: true }, NOW + 5 * 60_000],
    ] as const)("%s", (reason, change, nextAt) => expect(scheduleWait(facts(change))).toMatchObject({ reason, nextAt }))
})

describe("esperas do gasto", () => {
    it("a nova tentativa com configuração trocada só espera o que se resolve em 24 h", () => {
        expect(endsRetry({ nextAt: NOW + 6 * HOUR }, NOW)).toBe(false)
        expect(endsRetry({ nextAt: NOW + 25 * HOUR }, NOW)).toBe(true)
        expect(endsRetry({ nextAt: null }, NOW)).toBe(true)
    })

    const facts = (change: Partial<SpendingFacts> = {}): SpendingFacts => ({
        now: NOW,
        engine: { ok: true, reason: null },
        quota: { state: "ok", message: "", windows: [] } as unknown as SpendingFacts["quota"],
        billing: null,
        budget: { monthlyTokens: 1_000_000, monthlyUsd: 10, limits: { maxTokens: 200_000, maxCostUsd: 2 }, usdRequired: true },
        spent: { tokens: 0, usd: 0 },
        ...change,
    })

    it("com tudo em ordem, segue", () => expect(spendingWait(facts())).toBeNull())

    it("cota esgotada espera a renovação informada e, sem ela, 6 h", () => {
        const window = (resetsAt: string | null, percentUsed = 100) => ({ label: "5h", percentUsed, resetsAt }) as unknown as SpendingFacts["quota"]["windows"][number]
        const quota = (...windows: SpendingFacts["quota"]["windows"]) => ({ state: "exhausted", message: "Cota esgotada", windows }) as unknown as SpendingFacts["quota"]
        expect(spendingWait(facts({ quota: quota(window("2026-12-25T18:00:00.000Z")) }))).toMatchObject({ reason: "quota", nextAt: at("2026-12-25T18:00:00.000Z") })
        expect(spendingWait(facts({ quota: quota(window(null)) }))).toMatchObject({ reason: "quota", nextAt: NOW + 6 * HOUR })
        // Janela com folga não conta como renovação.
        expect(quotaReset([window("2026-12-25T16:00:00.000Z", 40), window("2026-12-26T16:00:00.000Z")], NOW)).toBe(at("2026-12-26T16:00:00.000Z"))
    })

    it("cobrança diferente da autorizada só anda com o dono; a que não pôde ser lida é conferida de novo", () => {
        expect(billingWait({ fingerprint: "a" }, "a", NOW)).toBeNull()
        expect(spendingWait(facts({ billing: billingWait({ fingerprint: "b" }, "a", NOW) }))).toMatchObject({ reason: "billing", nextAt: null })
        expect(spendingWait(facts({ billing: billingWait(null, "a", NOW) }))).toMatchObject({ reason: "engine", nextAt: NOW + 5 * 60_000 })
    })

    it("motor indisponível não troca de motor: espera", () => expect(spendingWait(facts({ engine: { ok: false, reason: "Sem chave" } }))).toMatchObject({ reason: "engine", message: "Sem chave", nextAt: NOW + 6 * HOUR }))

    it("orçamento no fim espera o mês seguinte, contado em São Paulo", () => {
        expect(spendingWait(facts({ spent: { tokens: 900_000, usd: 1 } }))).toMatchObject({ reason: "budget", nextAt: at("2027-01-01T03:00:00.000Z") })
        // 31/12 às 23h em São Paulo ainda é dezembro.
        expect(monthStart(at("2027-01-01T02:00:00.000Z"))).toBe(at("2026-12-01T03:00:00.000Z"))
    })

    it("basta uma entrega com base; a linha do épico não conta", () => {
        expect(evidenceWait([check({ ready: false }), check()], NOW)).toBeNull()
        expect(evidenceWait([check({ taskId: null }), check({ ready: false })], NOW)).toMatchObject({ reason: "evidence", nextAt: NOW + 6 * HOUR })
        expect(evidenceWait([], NOW)).toMatchObject({ reason: "evidence" })
    })
})

describe("orçamento", () => {
    const limits = { maxTokens: 200_000, maxCostUsd: 2 }
    const run = (change: Partial<RunSpend> = {}): RunSpend => ({ usage: { totalTokens: 50_000 }, cost: { tableUsd: 0.3, effectiveUsd: 0.2, estimatedUsd: null, note: null }, calls: { started: 1, settled: 1 }, limits, active: false, ...change })
    const unknown = { tableUsd: null, effectiveUsd: null, estimatedUsd: null, note: null }

    it("custo desconhecido e análise em andamento contam pelo teto, nunca como zero", () => {
        expect(spendOf([run()])).toEqual({ tokens: 50_000, usd: 0.2 })
        expect(spendOf([run({ cost: unknown })])).toEqual({ tokens: 50_000, usd: 2 })
        expect(spendOf([run({ active: true })])).toEqual({ tokens: 200_000, usd: 2 })
        expect(spendOf([run({ calls: { started: 2, settled: 1 } })])).toEqual({ tokens: 200_000, usd: 2 })
    })

    it("sem teto por análise, o custo desconhecido impede garantir o orçamento", () => {
        const spent = spendOf([run({ cost: unknown, limits: { ...limits, maxCostUsd: null } })])
        expect(spent.usd).toBeNull()
        expect(budgetWait({ monthlyTokens: 1_000_000, monthlyUsd: 10, limits, usdRequired: true }, spent)).toContain("custo desconhecido")
    })

    it("análise sem chamada à IA não gasta", () => expect(spendOf([run({ usage: { totalTokens: 0 }, cost: unknown, calls: { started: 0, settled: 0 } })])).toEqual({ tokens: 0, usd: 0 }))

    it("reserva o pior caso: só cabe se a análise inteira couber", () => {
        const budget = { monthlyTokens: 300_000, monthlyUsd: 5, limits, usdRequired: true }
        expect(budgetWait(budget, { tokens: 100_000, usd: 3 })).toBeNull()
        expect(budgetWait(budget, { tokens: 100_001, usd: 0 })).toContain("tokens")
        expect(budgetWait(budget, { tokens: 0, usd: 3.01 })).toContain("US$")
    })

    it("cobrança por uso exige orçamento e teto em dólares", () => {
        const budget = { monthlyTokens: 1_000_000, monthlyUsd: 10, limits, usdRequired: true }
        expect(budgetProblem(budget)).toBeNull()
        expect(budgetProblem({ ...budget, monthlyUsd: null })).toContain("cobra por uso")
        expect(budgetProblem({ ...budget, limits: { ...limits, maxCostUsd: null } })).toContain("teto em dólares")
        expect(budgetProblem({ ...budget, monthlyTokens: 100_000 })).toContain("ao menos uma análise")
        expect(budgetProblem({ ...budget, monthlyUsd: null, usdRequired: false })).toBeNull()
    })
})

describe("identidade da cobrança", () => {
    const account = (change: Partial<BillingAccount> = {}): BillingAccount => ({ id: "k1", name: "Principal", plan: "Pago por uso", kind: "usage", secret: "s1", ...change })
    const text = (...accounts: BillingAccount[]) => identityText({ engine: "opex", provider: "gemini", accounts })

    it("ordem e nome não mudam a origem; plano, chave e provedor mudam", () => {
        const [a, b] = [account(), account({ id: "k2", secret: "s2" })]
        expect(text(a, b)).toBe(text(b, { ...a, name: "Renomeada" }))
        expect(text(a)).not.toBe(text(account({ plan: "Assinatura" })))
        expect(text(a)).not.toBe(text(account({ secret: "outra" })))
        expect(text(a)).not.toBe(identityText({ engine: "opex", provider: "openai", accounts: [a] }))
    })

    it("com uma chave paga por uso entre assinaturas, a origem é paga por uso", () => expect(kindOf([account({ kind: "subscription" }), account()])).toBe("usage"))
})

it("só Desativado e Pausado são gravados; o resto é calculado", () => {
    const state = (change: Partial<Parameters<typeof monitorState>[0]> = {}) => monitorState({ stored: "active", running: false, checked: true, wait: null, ...change })
    expect(state({ stored: "disabled", running: true })).toBe("disabled")
    expect(state({ stored: "paused" })).toBe("paused")
    expect(state({ stored: "paused", running: true })).toBe("analyzing")
    expect(state({ checked: false })).toBe("collecting")
    expect(state({ wait: "evidence" })).toBe("collecting")
    expect(state({ wait: "budget" })).toBe("monitoring")
})
