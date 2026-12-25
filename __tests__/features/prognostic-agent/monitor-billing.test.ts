import { beforeEach, expect, it, vi } from "vitest"

/** Origem da cobrança do acompanhamento (OPE-279): o que muda a autorização e o que não muda. */

const mocks = vi.hoisted(() => ({ pool: vi.fn(), keys: vi.fn(), hosts: vi.fn() }))
vi.mock("@nandobfer/integracoes/modules/integrations/ia/ai/api-keys", () => ({ getAiProviderKeyPool: mocks.pool }))
vi.mock("@nandobfer/integracoes/modules/integrations/ia/features/ai/server/api-keys", () => ({ keyRingProvider: (id: string) => id, listAiApiKeys: mocks.keys }))
vi.mock("@/features/opencode-accounts/server/service", () => ({ listAuthProviders: mocks.hosts }))

import { readBilling } from "@/features/prognostic-agent/monitor/server/authorization"
import { settings } from "../../helpers/prognostic"

const account = (id: string, change: Record<string, unknown> = {}) => ({ id, label: id, method: "oauth", active: false, inRotation: true, ...change })
const host = (...accounts: ReturnType<typeof account>[]) => mocks.hosts.mockResolvedValue([{ id: "anthropic", name: "Anthropic", providers: ["anthropic"], accounts, envConnections: [] }])
const key = (id: string, apiKey = `segredo-${id}`) => ({ id, name: id, apiKey })
const print = async (change = {}) => (await readBilling(settings(change)))?.fingerprint

beforeEach(() => {
    vi.resetAllMocks()
    mocks.pool.mockResolvedValue([key("a"), key("b")])
    mocks.keys.mockResolvedValue([{ id: "a", billing: { mode: "usage" } }, { id: "b", billing: { mode: "usage" } }])
    host(account("c1", { active: true }), account("c2"))
})

it("chaves: trocar o modelo ou a ordem mantém a origem; segredo, chave em uso e plano a mudam", async () => {
    const before = await print()
    expect(before).toMatch(/^[a-f0-9]{64}$/)
    expect(await print({ opex: { provider: "gemini", model: "outro", variant: null } })).toBe(before)
    mocks.pool.mockResolvedValue([key("b"), key("a")])
    expect(await print()).toBe(before)
    mocks.pool.mockResolvedValue([key("a", "novo"), key("b")])
    expect(await print()).not.toBe(before)
    mocks.pool.mockResolvedValue([key("a")])
    expect(await print()).not.toBe(before)
})

it("contas do host: a rotação trocar a ativa não muda a origem; entrar ou sair conta muda", async () => {
    const before = await print({ engine: "opencode" })
    host(account("c1"), account("c2", { active: true }))
    expect(await print({ engine: "opencode" })).toBe(before)
    host(account("c1", { active: true }), account("c2", { inRotation: false }))
    expect(await print({ engine: "opencode" })).not.toBe(before)
})

it("falha ao ler a rotação não parece troca de contas; sem o plugin vale a conta ativa", async () => {
    const rotation = (failed?: true) => ({ available: false, reason: "", ...(failed ? { failed } : {}) })
    const provider = { id: "anthropic", name: "Anthropic", providers: ["anthropic"], accounts: [account("c1", { active: true })], envConnections: [] }
    mocks.hosts.mockResolvedValue([{ ...provider, rotation: rotation(true) }])
    expect(await readBilling(settings({ engine: "opencode" }))).toBeNull()
    mocks.hosts.mockResolvedValue([{ ...provider, rotation: rotation() }])
    expect(await print({ engine: "opencode" })).toMatch(/^[a-f0-9]{64}$/)
})

it("o que é mostrado não leva segredo nem resumo de cada chave", async () => {
    const dto = await readBilling(settings())
    expect(dto).toMatchObject({ engine: "opex", kind: "usage", warning: null })
    expect(dto!.accounts.map((item) => Object.keys(item))).toEqual([["name", "plan"], ["name", "plan"]])
    expect(JSON.stringify(dto)).not.toContain("segredo")
})

it("origem que não pode ser lida não pode ser autorizada", async () => {
    mocks.pool.mockRejectedValue(new Error("banco fora"))
    expect(await readBilling(settings())).toBeNull()
    mocks.pool.mockResolvedValue([])
    expect(await readBilling(settings())).toBeNull()
    expect(await readBilling(settings({ opex: { provider: null, model: null, variant: null } } as never))).toBeNull()
})
