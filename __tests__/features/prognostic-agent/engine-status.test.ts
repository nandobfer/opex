import { beforeEach, describe, expect, it, vi } from "vitest"

/** Bloqueio do disparo pela origem do consumo (OPE-277): assinatura só roda com a cobrança além da cota comprovadamente desligada. */

const { usage, ...mocks } = vi.hoisted(() => ({
    go: vi.fn(),
    command: vi.fn(),
    usage: async () => ({ state: "ok", message: null, meters: [{ label: "5h", percent: 20, resetsAt: null }], limitReached: false }),
}))

vi.mock("@nandobfer/integracoes/modules/integrations/ia/features/opencode-quota/server/go-usage", () => ({ getOpencodeGoUsage: usage, getOpencodeGoExtraUsage: mocks.go }))
vi.mock("@nandobfer/integracoes/modules/integrations/ia/features/command-code-usage/server/usage", () => ({ getCommandCodeUsage: usage, getCommandCodeExtraUsage: mocks.command }))
vi.mock("@/features/opencode-quota/server/service", () => ({ getOpencodeQuota: async () => ({ state: "error", message: "Sem leitura.", providers: [] }) }))
vi.mock("@/features/prognostic-agent/server/costs", () => ({ loadPricer: async () => null, pricingKnown: () => true }))

import { engineStatus } from "@/features/prognostic-agent/server/consumption"
import { settings } from "../../helpers/prognostic"

const opex = (provider: "opencode-go" | "command-code" | "gemini") => engineStatus(settings({ opex: { provider, model: "modelo", variant: null } }))
const host = (model: string) => engineStatus(settings({ engine: "opencode", opencode: { model, variant: null } }))

beforeEach(() => {
    vi.clearAllMocks()
    mocks.go.mockResolvedValue({ state: "off", keys: [] })
    mocks.command.mockResolvedValue({ state: "off", keys: [] })
})

describe("cobrança além da cota", () => {
    it("desligada libera; ligada bloqueia com o que fazer", async () => {
        expect(await opex("opencode-go")).toMatchObject({ ok: true, reason: null })
        expect(await opex("command-code")).toMatchObject({ ok: true, reason: null })
        mocks.go.mockResolvedValue({ state: "on", keys: ["Principal"] })
        mocks.command.mockResolvedValue({ state: "on", keys: ["Reserva"] })
        expect(await opex("opencode-go")).toMatchObject({ ok: false, reason: expect.stringMatching(/Use balance.*Principal.*Desligue/) })
        expect(await opex("command-code")).toMatchObject({ ok: false, reason: expect.stringMatching(/créditos comprados.*Reserva/) })
    })

    it("sem resposta do provedor não há prova: bloqueia", async () => {
        mocks.go.mockResolvedValue({ state: "unknown", keys: ["Principal"] })
        expect(await opex("opencode-go")).toMatchObject({ ok: false, reason: expect.stringContaining("Não foi possível confirmar") })
        mocks.go.mockRejectedValue(new Error("fora do ar"))
        expect((await opex("opencode-go")).ok).toBe(false)
    })

    it("no host a conta não pode ser conferida: assinatura com cobrança à parte é bloqueada", async () => {
        for (const model of ["opencode-go/glm", "command-code/glm", "commandcode/glm"]) expect(await host(model), model).toMatchObject({ ok: false, reason: expect.stringContaining("Use o motor Opex") })
        expect((await host("anthropic/claude")).ok).toBe(true)
        expect(mocks.go).not.toHaveBeenCalled()
    })

    it("provedor cobrado por uso não depende disso", async () => {
        expect((await opex("gemini")).ok).toBe(true)
        expect(mocks.go).not.toHaveBeenCalled()
    })
})
