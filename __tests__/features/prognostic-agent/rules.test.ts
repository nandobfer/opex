import { describe, expect, it } from "vitest"
import { branchOf, toggleDelivery } from "@/features/prognostic-agent/logic/branch"
import { capUnsupported, costBlock, limitReached } from "@/features/prognostic-agent/logic/budget"
import { isReadablePath } from "@/features/prognostic-agent/logic/code-paths"
import { activeChoice, compatibleVariant, missingChoice, resolveSettings } from "@/features/prognostic-agent/logic/config"
import { claimText, directionOf, factsFromCompare, viewOf } from "@/features/prognostic-agent/logic/facts"
import { expiredState, factPath } from "@/features/prognostic-agent/format"
import { COVERAGE_HINTS } from "@/features/observability/logic/coverage"
import { currentHealth, decideHealth, type HealthFacts } from "@/features/prognostic-agent/logic/health"
import { checkTarget, exposureIn, hoursOf, joinCoverage, provesStability, provesZero, referenceOf, type CheckTarget } from "@/features/prognostic-agent/logic/precheck"
import { accountsQuota, quotaOf } from "@/features/prognostic-agent/logic/quota"
import { periodInput, selectionOf } from "@/features/prognostic-agent/logic/selection"
import { splitOwnership } from "@/features/prognostic-agent/server/scope"
import { startRunSchema } from "@/features/prognostic-agent/schemas"
import { check, compareEnvelope, DAY, delivery, fact, finding, link, report, row, settings, stats, T1, T2, view } from "../../helpers/prognostic"

/** Regras puras do Agente Prognóstico (OPE-277). */

const NOW = Date.parse("2026-12-24T12:00:00Z")
const HOUR = 3_600_000
const at = (hours: number) => new Date(NOW - hours * HOUR).toISOString()

describe("base para avaliar, sem IA", () => {
    const target = (change: Partial<CheckTarget> = {}): CheckTarget => ({ taskId: T1, code: "OPE-1", title: "Lista", hasProject: true, publishedAt: at(500), hoursOnAir: 168, operations: [{ operation: "tasks.list.read", label: "Abrir a lista" }], shared: [], rows: [row()], coverage: { state: "ok", ratio: 1 }, zeroProven: false, failure: null, ...change })
    const codes = (change: Partial<CheckTarget>) => {
        const { ready, missing } = checkTarget(target(change))
        return { ready, codes: missing.map(({ code }) => code) }
    }

    it("com publicação, vínculo, uso e coleta há base", () => expect(codes({})).toEqual({ ready: true, codes: [] }))

    it.each([
        ["sem projeto", { hasProject: false }, "project"],
        ["não publicada", { publishedAt: null }, "publication"],
        ["pouco tempo no ar", { hoursOnAir: 5 }, "time"],
        ["fora do ar no período todo", { hoursOnAir: 0, rows: null }, "time"],
        ["sem vínculo confirmado", { operations: [] }, "link"],
        ["fonte fora do ar", { rows: null, failure: "Fonte indisponível." }, "source"],
        ["coleta incompleta", { coverage: { state: "partial", ratio: 0.4 } }, "coverage"],
        ["sem uso", { rows: [row({ a: stats(0), b: stats(0) })] }, "usage"],
        ["poucas medições", { rows: [row({ b: stats(5) })] }, "sample"],
    ] as [string, Partial<CheckTarget>, string][])("%s não tem base e diz o motivo", (_name, change, code) => {
        const result = codes(change)
        expect(result.ready).toBe(false)
        expect(result.codes).toContain(code)
    })

    it("falta de coleta não é apresentada como falta de uso", () => {
        const { missing } = checkTarget(target({ rows: [row({ a: stats(0), b: stats(0) })], coverage: { state: "uncollected", ratio: null } }))
        expect(missing.find(({ code }) => code === "usage")?.message).toContain("falta de coleta")
    })

    it("cobertura parcial acima do mínimo não comprova zero uso", () => {
        const usage = (change: Partial<CheckTarget>) => checkTarget(target({ rows: [], ...change })).missing.find(({ code }) => code === "usage")?.message
        expect(usage({ coverage: { state: "partial", ratio: 0.95 } })).toContain("pode ser falta de coleta")
        expect(usage({ coverage: { state: "ok", ratio: 0.95 } })).toContain("pode ser falta de coleta")
        expect(usage({ zeroProven: true })).toBe("Nenhum uso das operações no período, com a coleta comprovada.")

        const hint = { kind: "coverage" as const, message: COVERAGE_HINTS.unused }
        const missing = { kind: "coverage" as const, message: "O alvo respondeu, mas sem uma métrica." }
        expect(provesZero({ state: "partial", ratio: 0.95 }, [])).toBe(false)
        expect(provesZero({ state: "ok", ratio: 0.95 }, [])).toBe(false)
        expect(provesZero({ state: "ok", ratio: 1 }, [missing])).toBe(false)
        expect(provesZero({ state: "unknown", ratio: null }, [])).toBe(false)
        expect(provesZero({ state: "unused", ratio: 0.999 }, [hint])).toBe(true)
        expect(provesZero({ state: "ok", ratio: 1 }, [])).toBe(true)
    })

    it("sem período anterior ainda dá para avaliar, com o limite registrado", () => expect(codes({ rows: [row({ a: stats(0) })] })).toEqual({ ready: true, codes: ["reference"] }))

    it("a entrega só conta nos trechos em que esteve no ar, em horas cheias", () => {
        const window = { from: NOW - 100 * HOUR, to: NOW + 60_000 }
        // Publicada há 30,5 h, retirada há 20,5 h e publicada de novo há 5 h.
        const exposure = [{ from: at(30.5), to: at(20.5) }, { from: at(5), to: at(0) }]
        const stretches = exposureIn(exposure, window)
        expect(stretches).toEqual([{ from: NOW - 30 * HOUR, to: NOW - 21 * HOUR }, { from: NOW - 5 * HOUR, to: NOW }])
        expect(hoursOf(stretches)).toBe(14)
        expect(exposureIn([{ from: at(200), to: at(150) }], window)).toEqual([])
    })

    it("a referência é o período anterior de quem já estava no ar, ou o que havia antes da publicação", () => {
        const window = { from: NOW - 100 * HOUR, to: NOW, previousFrom: NOW - 200 * HOUR }
        expect(referenceOf(100 * HOUR, window, at(300))).toEqual({ from: NOW - 200 * HOUR, to: NOW - 100 * HOUR, exposed: true })
        expect(referenceOf(30 * HOUR, window, at(30))).toEqual({ from: NOW - 60 * HOUR, to: NOW - 30 * HOUR, exposed: false })
        expect(referenceOf(100 * HOUR, window, at(150))).toEqual({ from: NOW - 200 * HOUR, to: NOW - 150 * HOUR, exposed: false })
    })

    it("um trecho sem cobertura conhecida ou incompleto impede dizer que o conjunto está completo", () => {
        const part = (hours: number, state: "ok" | "partial" | "unused" | "unknown", ratio: number | null) => ({ stretch: { from: 0, to: hours * HOUR }, coverage: { state, ratio } })
        expect(joinCoverage([part(10, "ok", 1), part(30, "partial", 0.6)])).toEqual({ state: "partial", ratio: 0.7 })
        expect(joinCoverage([part(1, "unused", 1), part(1, "unused", 1)])).toEqual({ state: "unused", ratio: 1 })
        expect(joinCoverage([part(1, "ok", 1), part(1, "unknown", null)])).toEqual({ state: "unknown", ratio: null })
    })
})

describe("saúde da entrega", () => {
    const stable = { [T1]: { ok: true, reason: "Sem piora." } }
    const state = (...args: Parameters<typeof decideHealth>) => decideHealth(...args)[0]?.state

    it("vem do achado mais grave da própria entrega", () => {
        expect(state([check()], report([finding({ kind: "opportunity" }), finding({ severity: "critical" })]), stable)).toBe("problem")
        expect(state([check()], report([finding({ severity: "critical", confidence: "low" })]), stable)).toBe("attention")
        expect(state([check()], report([finding({ kind: "opportunity" })]), stable)).toBe("could_improve")
    })

    it("estável exige prova: comparação inconclusiva, achado recusado ou falta de base não viram estável", () => {
        expect(state([check()], report([]), stable)).toBe("stable")
        expect(state([check()], report([]), { [T1]: { ok: false, reason: "Inconclusiva." } })).toBeNull()
        expect(state([check()], report([], 1), stable)).toBeNull()
        expect(state([check({ ready: false })], report([]), stable)).toBeNull()
        expect(state([check()], null, stable)).toBeNull()
    })

    it("a prova de estabilidade recusa amostra parcial, intervalo largo e tempo pior", () => {
        const full = { a: { state: "ok" as const, ratio: 1 }, b: { state: "ok" as const, ratio: 1 } }
        const steady = row({ b: stats(1_000, 5), verdict: "inconclusive", errorRateInterval: { low: -0.006, high: 0.006 } })
        expect(provesStability([steady], full).ok).toBe(true)
        expect(provesStability([steady, row({ b: stats(3) })], full).ok).toBe(false)
        expect(provesStability([row({ ...steady, errorRateInterval: { low: -0.1, high: 0.1 } })], full).ok).toBe(false)
        expect(provesStability([row({ ...steady, b: stats(1_000, 5, 200) })], full).ok).toBe(false)
        expect(provesStability([steady, row({ b: stats(0) })], full)).toEqual({ ok: false, reason: "Uma operação usada antes ficou sem medição no período." })
        expect(provesStability([steady], { ...full, a: { state: "partial", ratio: 0.5 } }).ok).toBe(false)
    })

    const base: HealthFacts = { taskId: T1, code: "OPE-1", title: "Lista", published: true, lastPublishedAt: at(500), result: null, lastAttempt: null }
    const result = { state: "stable" as const, reason: "Sem piora.", runId: "r1", at: at(20), windowTo: at(20) }

    it("falha ou cancelamento não apaga o último resultado e a tentativa continua visível", () => {
        for (const status of ["failed", "cancelled", "interrupted", "no_evidence"] as const) {
            const health = currentHealth({ ...base, result, lastAttempt: { runId: "r2", status, at: at(1), reason: "x" } })
            expect(health).toMatchObject({ state: "stable", result, lastAttempt: { runId: "r2", status } })
        }
    })

    it("nova publicação depois do resultado põe em reavaliação", () => {
        expect(currentHealth({ ...base, result, lastPublishedAt: at(5) }).state).toBe("reassessing")
        expect(currentHealth({ ...base, result }).state).toBe("stable")
    })

    it("sem resultado: não avaliada, ou aguardando dados quando a coleta já tentou", () => {
        expect(currentHealth(base).state).toBe("not_evaluated")
        expect(currentHealth({ ...base, published: false }).state).toBe("not_evaluated")
        expect(currentHealth({ ...base, lastAttempt: { runId: "r2", status: "failed", at: at(1), reason: "x" } }).state).toBe("not_evaluated")
        expect(currentHealth({ ...base, lastAttempt: { runId: "r2", status: "no_evidence", at: at(1), reason: "Poucas medições." } })).toMatchObject({ state: "waiting", reason: "Poucas medições." })
    })
})

describe("dono de cada operação", () => {
    it("só o vínculo confirmado e exclusivo pertence à entrega; compartilhado e hipótese ficam no épico", () => {
        const { exclusive, shared, epic } = splitOwnership([
            link(),
            link({ operation: "tasks.save", shared: true }),
            link({ operation: "tasks.save", shared: true, taskId: T2 }),
            link({ operation: "tasks.move", state: "hypothesis" }),
            link({ operation: "tasks.drop", state: "rejected" }),
            link({ taskId: T2, state: "hypothesis" }),
        ])
        expect(exclusive.get(T1)?.map(({ operation }) => operation)).toEqual(["tasks.list.read"])
        expect(exclusive.has(T2)).toBe(false)
        expect(shared.get(T2)).toEqual(["tasks.save"])
        expect(epic.get("opex")?.map(({ operation }) => operation)).toEqual(["tasks.save", "tasks.move"])
    })
})

describe("fatos", () => {
    it("trazem valor, denominador, unidade, período e referência da medição", () => {
        const facts = factsFromCompare(compareEnvelope(), { filter: "operations", ownerOf: () => T1, input: { query: "compare" } })
        expect(facts.find(({ metric }) => metric === "error_rate")).toMatchObject({ value: 0.08, unit: "fração", denominator: 1_000, verdict: "worse", taskId: T1, reference: { value: 0.005, denominator: 1_000 } })
        expect(new Set(facts.map(({ key }) => key)).size).toBe(facts.length)
    })

    it("sem denominador não existe taxa, em vez de zero", () => {
        const facts = factsFromCompare(compareEnvelope({ items: [row({ b: stats(0) })] }), { filter: "operations", ownerOf: () => null, input: { query: "compare" } })
        expect(facts.map(({ metric }) => metric)).toEqual(["usage"])
    })

    it("zero sem coleta comprovada vira medição desconhecida e não sustenta queda", () => {
        const usage = (ratio: number, items = [row({ b: stats(0) })]) => ({ id: "F1", collectedAt: at(0), ...factsFromCompare(compareEnvelope({ items, ratio }), { filter: "operations", ownerOf: () => T1, input: { query: "compare" } }).find(({ metric }) => metric === "usage")! })
        expect(usage(0.95)).toMatchObject({ value: null, reference: { value: 1_000 } })
        expect(directionOf(usage(0.95))).toBeNull()
        expect(claimText(usage(0.95), "value")).toBe("Uso: Abrir a lista: sem medição. Zero não comprovado: faltou coleta em parte do recorte.")
        expect(directionOf(usage(1))).toBe("down")
        // O mesmo vale para a referência: antes sem coleta, agora com uso, não é aumento.
        expect(directionOf(usage(0.95, [row({ a: stats(0) })]))).toBeNull()
        // 3% a menos com 5% sem coleta pode ser só a coleta; metade, não.
        expect(directionOf(usage(0.95, [row({ b: stats(970) })]))).toBeNull()
        expect(directionOf(usage(0.95, [row({ b: stats(500) })]))).toBe("down")
    })

    it("entre versões, a contagem não tem sentido; a taxa tem", () => {
        const facts = factsFromCompare(compareEnvelope({ items: [row({ b: stats(500, 40) })] }), { filter: "x", ownerOf: () => null, input: { query: "compare", compareBy: "release", a: "b1", b: "b2" } })
        const by = (metric: string) => directionOf(facts.find((item) => item.metric === metric)!)
        expect(by("usage")).toBeNull()
        expect(by("error_rate")).toBe("up")
    })

    it("o atalho repete a consulta: versões comparadas, tipo de ocorrência e filtros", () => {
        const params = (change: Parameters<typeof viewOf>[0]) => Object.fromEntries(new URL(factPath({ projectId: "opex", environment: "production", layer: null, view: viewOf(change, { from: at(10), to: at(0) }, "tasks.list.read") }), "https://opex.example").searchParams)
        expect(params({ query: "compare", compareBy: "release", a: "b1", b: "b2" })).toMatchObject({ aba: "comparar", comparar: "versao", a: "b1", b: "b2", operacoes: "tasks.list.read", de: at(10), ate: at(0) })
        expect(params({ query: "evidence", kind: "slow", tasks: [T1], releases: ["b1", "b2"] })).toMatchObject({ aba: "evidencias", tipo: "slow", tarefas: T1, versoes: "b1,b2" })
        expect(params({ query: "compare" })).not.toHaveProperty("comparar")
    })

    it("a expiração vem da data medida: ocorrências em 30 dias, resumos em 400, no todo ou em parte", () => {
        const days = (count: number) => new Date(NOW - count * DAY).toISOString()
        const measured = (metric: "occurrences" | "error_rate", from: number, to: number) => fact({ metric, reference: null, window: { from: days(from), to: days(to) } })
        expect(expiredState(measured("occurrences", 60, 53), NOW)).toBe("full")
        expect(expiredState(measured("occurrences", 40, 10), NOW)).toBe("partial")
        expect(expiredState(measured("occurrences", 7, 0), NOW)).toBeNull()
        expect(expiredState(measured("error_rate", 60, 53), NOW)).toBeNull()
        expect(expiredState(measured("error_rate", 420, 410), NOW)).toBe("full")
        // Duas versões fora do ar numa consulta que vai até hoje: vale o que foi medido, não a janela da consulta.
        const versions = (from: number, to: number) => ({ ...measured("error_rate", 420, 410), view: view({ from: days(480), to: days(0), versions: { a: "b1", b: "b2" } }), reference: { ...fact().reference!, from: days(from), to: days(to) } })
        expect(expiredState(versions(470, 430), NOW)).toBe("full")
        expect(expiredState(versions(420, 390), NOW)).toBe("partial")
    })
})

describe("ramo", () => {
    const dependents = { a: ["b"], b: ["c", "a"], c: [] }
    it("traz as que dependem da escolhida, sem travar em ciclo", () => expect(branchOf("a", dependents)).toEqual(["a", "b", "c"]))
    it("marcar pula as não publicadas; desmarcar tira só a própria", () => {
        expect(toggleDelivery([], "a", dependents, new Set(["a", "c"]))).toEqual(["a", "c"])
        expect(toggleDelivery(["a", "c"], "a", dependents, new Set(["a", "c"]))).toEqual(["c"])
    })
    it("a escolha perde a entrega que deixou de poder entrar", () => {
        const preview = { deliveries: [delivery(), delivery({ taskId: T2, selectable: false })] }
        expect(selectionOf(preview, null)).toEqual({ ids: [T1], whole: true })
        expect(selectionOf(preview, [T2])).toEqual({ ids: [], whole: false })
    })
})

describe("configuração", () => {
    const [agent, epic, run] = [settings(), settings({ engine: "opencode" }), settings({ readCode: true })]
    it("a da análise vence a do épico, que vence a do agente", () => {
        expect(resolveSettings(agent, epic, run)).toEqual({ source: "run", settings: run })
        expect(resolveSettings(agent, epic, null)).toEqual({ source: "epic", settings: epic })
        expect(resolveSettings(agent, null, null)).toEqual({ source: "agent", settings: agent })
    })
    it("trocar o motor mantém a escolha do outro e a variante só fica se existir no modelo novo", () => {
        const { opex, opencode } = settings()
        expect(activeChoice(epic)).toEqual({ provider: null, ...opencode })
        expect(epic.opex).toEqual(opex)
        expect(compatibleVariant("high", ["low"])).toBeNull()
        expect(compatibleVariant("high", ["low", "high"])).toBe("high")
    })
    it("diz o que falta escolher", () => {
        expect(missingChoice(settings({ opex: { provider: null, model: "", variant: null } }))).toContain("provedor")
        expect(missingChoice(settings({ engine: "opencode", opencode: { model: "", variant: null } }))).toContain("modelo")
        expect(missingChoice(agent)).toBeNull()
    })
})

describe("limites e cota", () => {
    it("teto em dólares: só segue se o pior caso couber e o preço for conhecido", () => {
        expect(costBlock(null, null, null)).toBeNull()
        expect(costBlock(1, 0.4, 0.5)).toBeNull()
        expect(costBlock(1, 0.6, 0.5)).toContain("teto")
        expect(costBlock(1, null, 0.1)).toContain("desconhecido")
        expect(costBlock(1, 0, null)).toContain("desconhecido")
    })
    it("teto que não dá para garantir bloqueia antes do disparo", () => {
        expect(capUnsupported("opencode", 1, true)).toContain("OpenCode no host")
        expect(capUnsupported("opex", 1, false)).toContain("desconhecido")
        expect(capUnsupported("opex", 1, true)).toBeNull()
        expect(capUnsupported("opencode", null, false)).toBeNull()
    })
    it("passos e tokens param no limite", () => {
        const limits = { maxSteps: 3, maxTokens: 100 }
        expect(limitReached({ steps: 2, tokens: 99 }, limits)).toBeNull()
        expect(limitReached({ steps: 3, tokens: 0 }, limits)).toContain("passos")
        expect(limitReached({ steps: 0, tokens: 100 }, limits)).toContain("tokens")
    })
    it("só a cota comprovadamente esgotada bloqueia", () => {
        expect(quotaOf([]).state).toBe("unknown")
        expect(quotaOf([{ label: "5h", percentUsed: 100, resetsAt: null }]).state).toBe("exhausted")
        const account = (name: string, usedPercent: number | null) => ({ label: "5h", account: name, usedPercent, resetAt: null })
        expect(accountsQuota([account("a", 100), account("b", 40)]).state).toBe("ok")
        expect(accountsQuota([account("a", 100), account("b", 100)]).state).toBe("exhausted")
        expect(accountsQuota([account("a", null)]).state).toBe("unknown")
    })
})

describe("código e período", () => {
    it("ambiente, chaves e caminhos de fora nunca são lidos", () => {
        for (const path of [".env", "app/.env.local", "certs/server.pem", "config/secrets.yml", "../fora.ts", "/etc/passwd", "node_modules/x/index.js", "pnpm-lock.yaml"]) expect(isReadablePath(path), path).toBe(false)
        for (const path of ["src/app/page.tsx", "src/features/tokens/token-list.ts"]) expect(isReadablePath(path), path).toBe(true)
    })
    it("dias escolhidos viram o intervalo inteiro em São Paulo", () => {
        expect(periodInput({ kind: "custom", start: "2026-12-01", end: "2026-12-02" })).toEqual({ from: "2026-12-01T03:00:00.000Z", to: "2026-12-03T03:00:00.000Z" })
        expect(periodInput({ kind: "custom", start: "2026-12-01", end: "" })).toBeNull()
    })
    it("o pedido exige período de 24 horas a 90 dias", () => {
        const parse = (from: string, to: string) => startRunSchema.safeParse({ key: "chave-123", epicId: T1, from, to }).success
        expect(parse("2026-12-01T00:00:00Z", "2026-12-08T00:00:00Z")).toBe(true)
        expect(parse("2026-12-01T00:00:00Z", "2026-12-01T10:00:00Z")).toBe(false)
        expect(parse("2026-01-01T00:00:00Z", "2026-12-01T00:00:00Z")).toBe(false)
        expect(startRunSchema.safeParse({ key: "chave-123", epicId: T1 }).success).toBe(false)
    })
})
