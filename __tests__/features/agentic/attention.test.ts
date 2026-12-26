import { describe, expect, it } from "vitest"
import { workbenchAttention, type AttentionRefinement, type AttentionWorkbench } from "@/features/agentic/attention"

const NOW = Date.UTC(2026, 11, 25, 12)
const ago = (ms: number) => new Date(NOW - ms)
const SELF = { id: "este", preview: false }
const STARTED = ago(10 * 60_000)

const workbench = (overrides: Partial<AttentionWorkbench> = {}): AttentionWorkbench => ({ stage: "plan_review", runState: "idle", live: false, pendingPermissions: [], pendingForms: [], turnStartedAt: STARTED, ...overrides })
const refinement = (overrides: Partial<AttentionRefinement> = {}): AttentionRefinement => ({ runState: "idle", live: false, pendingPermissions: [], pendingForms: [], turnStartedAt: STARTED, resolved: false, closedAt: null, ...overrides })
const requests = (overrides: Partial<AttentionWorkbench> = {}, linked: AttentionRefinement | null = null) => workbenchAttention(workbench(overrides), linked, SELF, NOW)
/** Motivo do pedido principal e as chaves de todos. */
const attention = (...args: Parameters<typeof requests>) => {
    const open = requests(...args)
    return open && { reason: open[0]!.reason, keys: open.map((request) => request.key) }
}

describe("workbenchAttention", () => {
    it.each(["spec_ready", "plan_review", "sentinel_blocked", "adversarial_blocked", "preview", "pr_open", "changes_requested"] as const)("etapa %s parada pede o dono, com uma chave por turno", (stage) => {
        const first = attention({ stage })
        expect(first?.reason).toBeTruthy()
        expect(first?.keys).toEqual([`stage:${stage}:${STARTED.getTime()}`])
        expect(attention({ stage, turnStartedAt: ago(1000) })?.keys).not.toEqual(first?.keys)
    })

    it("cada pergunta e cada permissão tem a própria chave, mesmo com o agente em execução", () => {
        expect(attention({ stage: "implementing", runState: "running", live: true, pendingForms: [{ id: "f1" }, { id: "f2" }] })?.keys).toEqual(["form:f1", "form:f2"])
        expect(attention({ stage: "implementing", runState: "running", live: true, pendingPermissions: [{ id: "p1" }] })?.keys).toEqual(["permission:p1"])
    })

    it("com pergunta e permissão abertas, cada uma leva o próprio motivo, e a permissão vem primeiro", () => {
        expect(requests({ stage: "implementing", runState: "running", live: true, pendingForms: [{ id: "f1" }], pendingPermissions: [{ id: "p1" }] })).toEqual([
            { key: "permission:p1", reason: "Aguardando você permitir uma ação" },
            { key: "form:f1", reason: "Aguardando você responder uma pergunta" },
        ])
    })

    it("o motivo do Sentinela usa as decisões pendentes, e responder uma delas não muda a chave", () => {
        const two = attention({ stage: "plan_review", sentinel: { pendingDecisions: 2 } })
        const one = attention({ stage: "plan_review", sentinel: { pendingDecisions: 1 } })
        expect(two?.reason).toContain("2")
        expect(one?.keys).toEqual(two?.keys)
    })

    it.each([
        ["agente trabalhando", { stage: "implementing", runState: "running", live: true }],
        ["turno vivo em uma prévia", { stage: "implementing", runState: "running", runOwner: { id: "previa", preview: true }, heartbeatAt: ago(5_000) }],
        ["espera de vaga", { stage: "implementing", runState: "queued" }],
        ["turno que ainda vai começar", { stage: "implementing", runState: "idle" }],
        ["início pendente", { pendingTurn: { kind: "plan" } }],
        ["mesa concluída", { stage: "done" }],
        ["mesa em exclusão", { runState: "failed", deletionRequestedAt: ago(1000) }],
        ["retomada automática em curso", { stage: "implementing", runState: "interrupted", restart: { status: "pending" } }],
        ["parada pedida pelo dono", { stage: "implementing", runState: "interrupted", stopRequestedAt: ago(1000) }],
    ] as [string, Partial<AttentionWorkbench>][])("não avisa: %s", (_, overrides) => {
        expect(attention(overrides)).toBeNull()
    })

    it("etapa definida à mão avisa, mesmo com a marca que parou o turno anterior", () => {
        expect(attention({ stage: "pr_open", stopRequestedAt: ago(1000) })?.keys).toEqual([`stage:pr_open:${STARTED.getTime()}`])
        expect(attention({ stage: "pr_open", runState: "interrupted", stopRequestedAt: ago(1000) })).toBeNull()
    })

    it("falha, interrupção e turno sem batimento avisam; a queda depois de reconectar é outro pedido", () => {
        expect(attention({ stage: "implementing", runState: "failed" })?.keys).toEqual([`halt:implementing:${STARTED.getTime()}:0`])
        const orphan = attention({ stage: "implementing", runState: "running", runOwner: { id: "outro", preview: false }, heartbeatAt: ago(5 * 60_000) })
        expect(orphan?.keys).toEqual([`halt:implementing:${STARTED.getTime()}:0`])
        expect(attention({ stage: "implementing", runState: "interrupted" })?.keys).toEqual(orphan?.keys)
        expect(attention({ stage: "implementing", runState: "interrupted", reconnect: { outcome: "attached", at: ago(60_000) } })?.keys).not.toEqual(orphan?.keys)
    })

    it("em Refinando quem manda é o refinamento da tarefa", () => {
        expect(attention({ stage: "refining" }, refinement({ pendingForms: [{ id: "q1" }] }))?.keys).toEqual(["form:q1"])
        expect(attention({ stage: "refining" }, refinement({ runState: "running", live: true }))).toBeNull()
        expect(attention({ stage: "refining" }, refinement({ runState: "failed" }))?.keys[0]).toMatch(/^halt:refining:/)
        // Resolvido com a mesa ainda em "Refinando" é passagem; encerrado pelo dono não avisa.
        expect(attention({ stage: "refining" }, refinement({ resolved: true }))).toBeNull()
        expect(attention({ stage: "refining" }, refinement({ closedAt: ago(1000), stopRequestedAt: ago(1000) }))).toBeNull()
    })
})
