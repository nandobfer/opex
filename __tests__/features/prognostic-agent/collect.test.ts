import { calls } from "../../helpers/observability-mocks"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { runObservabilityRollup } from "@/features/observability/server/consolidate"
import { setOperationLink } from "@/features/observability/server/links"
import { clearLiveCache } from "@/features/observability/server/live"
import { directionOf } from "@/features/prognostic-agent/logic/facts"
import { collectEvidence } from "@/features/prognostic-agent/server/collect"
import { loadEpicScope, loadLinks, splitOwnership } from "@/features/prognostic-agent/server/scope"
import { forgetFlushes } from "@/features/telemetry/server/flushes"
import { addDelivery, addOpexRelease, addRollup, addTask, confirmFlush, DAY, github, HOUR, prometheus, resetObservability, sha, taskId } from "../../helpers/observability"

/** Coleta por entrega contra o contrato real da observabilidade: exposição, referência e prova de zero (OPE-277). */

const NOW = Date.parse("2026-12-24T12:00:00Z")
const [T1, EPIC] = [taskId(1), taskId(9)] as [string, string]
const ago = (hours: number) => new Date(NOW - hours * HOUR).toISOString()

beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOW })
    resetObservability()
    clearLiveCache()
    calls.log.mockClear()
    github.size = 3
    addTask(EPIC, "OPE-9")
    addTask(T1, "OPE-1", { epicId: EPIC })
    addDelivery(T1, sha(2))
    prometheus.oldest = NOW - 20 * DAY
    // A série precisa existir: sem ela, a fonte não comprova nem o zero.
    prometheus.request(NOW - 15 * DAY)
})
afterEach(() => void vi.useRealTimers())

const use = (hoursAgo: number, count: number, buildId: string, errors = 0) => {
    addRollup(NOW - hoursAgo * HOUR, { operation: "tasks.list.read", count, buildId })
    if (errors > 0) addRollup(NOW - hoursAgo * HOUR, { operation: "tasks.list.read", outcome: "error", errorType: "timeout", count: errors, buildId })
}

async function collect(hours = 100) {
    await runObservabilityRollup(new Date(NOW))
    await setOperationLink({ project: "opex", operation: "tasks.list.read", taskId: T1, state: "confirmed", origin: "manual" }, "dono", new Date(NOW))
    const window = { from: NOW - hours * HOUR, to: NOW, previousFrom: NOW - 2 * hours * HOUR }
    const { deliveries, projects } = await loadEpicScope(EPIC, window, NOW)
    const ownership = splitOwnership(await loadLinks({ projects }, deliveries))
    const { checks, facts } = await collectEvidence({ scope: { kind: "grant", id: "g", projects: ["opex"], environments: ["production"], from: window.previousFrom, to: window.to }, window, epic: { code: "OPE-9", title: "Épico" }, deliveries, ownership, signal: new AbortController().signal, onCheck: async () => undefined, onStep: async () => undefined })
    const own = facts.filter((fact) => fact.taskId === T1)
    return { check: checks[0]!, own, usage: own.find(({ metric }) => metric === "usage"), codes: checks[0]!.missing.map(({ code }) => code) }
}

describe("medições de uma entrega", () => {
    it("depois do rollback, o uso da versão antiga não é da entrega", async () => {
        addOpexRelease("b1", sha(1), [NOW - 90 * HOUR, NOW - 20 * HOUR])
        addOpexRelease("b2", sha(3), [NOW - 60 * HOUR])
        use(70, 40, "b1")
        use(40, 50, "b2", 5)
        use(10, 900, "b1", 300)
        const { check, own, usage } = await collect()
        expect(check).toMatchObject({ ready: true, code: "OPE-1" })
        expect(usage).toMatchObject({ value: 55, window: { from: ago(60), to: ago(20) }, reference: { label: "Antes da publicação", value: 40, to: ago(60) }, view: { tab: "operacoes", tasks: [T1] } })
        expect(own.find(({ metric }) => metric === "error_rate")).toMatchObject({ denominator: 55, value: 5 / 55 })
    })

    it("republicada, soma só os trechos em que esteve no ar", async () => {
        addOpexRelease("b1", sha(1), [NOW - 90 * HOUR, NOW - 50 * HOUR])
        addOpexRelease("b2", sha(3), [NOW - 60 * HOUR, NOW - 20 * HOUR])
        use(55, 30, "b2")
        use(40, 900, "b1")
        use(10, 20, "b2")
        const { check, usage } = await collect()
        expect(check.ready).toBe(true)
        expect(usage).toMatchObject({ value: 50, window: { from: ago(60), to: ago(0) } })
    })

    it("republicada com o mesmo ritmo de uso não mostra queda", async () => {
        // 24 h no ar, 48 h retirada e 24 h no ar, sempre com uma medição por hora.
        addOpexRelease("b1", sha(1), [NOW - 190 * HOUR, NOW - 72 * HOUR])
        addOpexRelease("b2", sha(3), [NOW - 96 * HOUR, NOW - 24 * HOUR])
        for (let hour = 190; hour > 0; hour--) use(hour, 1, (hour <= 96 && hour > 72) || hour <= 24 ? "b2" : "b1")
        const { usage } = await collect(96)
        expect(usage).toMatchObject({ value: 48, reference: { value: 48, comparable: true, from: ago(144), to: ago(96) } })
        expect(directionOf(usage!)).toBeNull()
    })

    it("sem referência do mesmo tempo no ar, a contagem não mostra sentido", async () => {
        // Publicada há 150 h: só há 50 h antes dela para comparar com as 100 h do período.
        addOpexRelease("b1", sha(1), [NOW - 199 * HOUR])
        addOpexRelease("b2", sha(3), [NOW - 150 * HOUR])
        use(170, 50, "b1")
        use(40, 100, "b2")
        const { usage } = await collect()
        expect(usage).toMatchObject({ value: 100, reference: { value: 50, comparable: false } })
        expect(directionOf(usage!)).toBeNull()
        expect(usage?.gaps.join(" ")).toContain("100 h no ar e a referência tem 50 h")
    })

    it("retirada antes do período não tem o que medir, mesmo com uso da operação", async () => {
        addOpexRelease("b1", sha(1), [NOW - 190 * HOUR, NOW - 120 * HOUR])
        addOpexRelease("b2", sha(3), [NOW - 180 * HOUR])
        use(10, 900, "b1")
        const { check, own, codes } = await collect()
        expect(check.ready).toBe(false)
        expect(codes).toContain("time")
        expect(own).toEqual([])
    })
})

describe("zero uso", () => {
    const zero = async () => {
        const { check } = await collect(50)
        return check.missing.find(({ code }) => code === "usage")?.message
    }
    beforeEach(() => {
        addOpexRelease("b2", sha(3), [NOW - 190 * HOUR])
        use(30, 5, "outra")
    })

    it("com a coleta comprovada, diz que ninguém usou", async () => {
        expect(await zero()).toBe("Nenhum uso das operações no período, com a coleta comprovada.")
    })

    it("com um trecho sem gravação confirmada, não diz", async () => {
        // 2 h de 50 sem confirmação: cobertura de 96%, acima do mínimo de comparação.
        confirmFlush(NOW - 2 * HOUR)
        forgetFlushes()
        expect(await zero()).toContain("pode ser falta de coleta")
    })
})
