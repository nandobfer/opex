import { NextRequest } from "next/server"
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ list: vi.fn(), connectWithKey: vi.fn(), activate: vi.fn(), order: vi.fn(), select: vi.fn(), exportAccounts: vi.fn(), previewImport: vi.fn(), importAccounts: vi.fn() }))
vi.mock("@/features/opencode-accounts/server/service", () => ({ listAuthProviders: mocks.list, connectWithKey: mocks.connectWithKey, activateAccount: mocks.activate, setAccountOrder: mocks.order, setAccountSelected: mocks.select }))
vi.mock("@/features/opencode-accounts/server/transfer", () => ({ exportAccounts: mocks.exportAccounts, previewImport: mocks.previewImport, importAccounts: mocks.importAccounts }))

import { GET } from "@/app/api/ai/providers/opencode/accounts/route"
import { POST as POST_KEY } from "@/app/api/ai/providers/opencode/accounts/[integrationId]/key/route"
import { POST as ACTIVATE } from "@/app/api/ai/providers/opencode/accounts/credentials/[credentialId]/activate/route"
import { PUT as PUT_ORDER } from "@/app/api/ai/providers/opencode/accounts/[integrationId]/order/route"
import { PATCH as PATCH_SELECTION } from "@/app/api/ai/providers/opencode/accounts/credentials/[credentialId]/selection/route"
import { POST as EXPORT } from "@/app/api/ai/providers/opencode/accounts/export/route"
import { POST as IMPORT } from "@/app/api/ai/providers/opencode/accounts/import/route"
import { POST as PREVIEW } from "@/app/api/ai/providers/opencode/accounts/import/preview/route"
import { DomainError } from "@/lib/api/route"

const BASE = "http://localhost/api/ai/providers/opencode/accounts"
const postKey = (body: unknown) =>
    POST_KEY(new NextRequest(`${BASE}/anthropic/key`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }), { params: Promise.resolve({ integrationId: "anthropic" }) })

beforeEach(() => vi.clearAllMocks())

describe("rotas das contas do OpenCode", () => {
    it("GET lista os providers", async () => {
        mocks.list.mockResolvedValue([{ id: "anthropic" }])
        const res = await GET(new NextRequest(BASE), { params: Promise.resolve({}) })
        expect(res.status).toBe(200)
        expect((await res.json()).data).toEqual([{ id: "anthropic" }])
    })

    it("POST da chave valida o corpo e não devolve a chave", async () => {
        expect((await postKey({ key: "" })).status).toBe(400)
        expect(mocks.connectWithKey).not.toHaveBeenCalled()
        const res = await postKey({ key: "sk-SEGREDO", label: "Pessoal" })
        expect(res.status).toBe(200)
        expect(mocks.connectWithKey).toHaveBeenCalledWith("anthropic", { key: "sk-SEGREDO", label: "Pessoal" })
        expect(JSON.stringify(await res.json())).not.toContain("sk-SEGREDO")
    })

    it("erro de regra vira a resposta padronizada", async () => {
        mocks.activate.mockRejectedValue(new DomainError(404, "Conta não encontrada no OpenCode", "OPENCODE_ACCOUNT_NOT_FOUND"))
        const res = await ACTIVATE(new NextRequest(`${BASE}/credentials/c1/activate`, { method: "POST" }), { params: Promise.resolve({ credentialId: "c1" }) })
        expect(res.status).toBe(404)
        expect((await res.json()).code).toBe("OPENCODE_ACCOUNT_NOT_FOUND")
    })

    it("PUT da ordem e PATCH da seleção validam o corpo", async () => {
        const send = (method: string, body: unknown) => ({ method, body: JSON.stringify(body), headers: { "content-type": "application/json" } })
        expect((await PUT_ORDER(new NextRequest(`${BASE}/anthropic/order`, send("PUT", { order: [] })), { params: Promise.resolve({ integrationId: "anthropic" }) })).status).toBe(400)
        const ordered = await PUT_ORDER(new NextRequest(`${BASE}/anthropic/order`, send("PUT", { order: ["c2", "c1"] })), { params: Promise.resolve({ integrationId: "anthropic" }) })
        expect(ordered.status).toBe(200)
        expect(mocks.order).toHaveBeenCalledWith("anthropic", ["c2", "c1"])
        expect((await PATCH_SELECTION(new NextRequest(`${BASE}/credentials/c1/selection`, send("PATCH", { selected: "sim" })), { params: Promise.resolve({ credentialId: "c1" }) })).status).toBe(400)
        mocks.select.mockRejectedValue(new DomainError(409, "Esta é a conta ativa", "OPENCODE_ROTATION_ACTIVE"))
        const refused = await PATCH_SELECTION(new NextRequest(`${BASE}/credentials/c1/selection`, send("PATCH", { selected: false })), { params: Promise.resolve({ credentialId: "c1" }) })
        expect(refused.status).toBe(409)
        expect(mocks.select).toHaveBeenCalledWith("c1", false)
    })
})

describe("rotas do Exportar / Importar (OPE-237)", () => {
    const json = (body: unknown) => ({ method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } })
    const entry = { id: "cred_a", integrationID: "anthropic", label: "Pessoal", active: true, value: { type: "key", key: "sk-SEGREDO" } }
    const none = { params: Promise.resolve({}) }

    it("POST export devolve o JSON sem cache", async () => {
        mocks.exportAccounts.mockResolvedValue({ json: "[]", count: 1, providers: ["anthropic"] })
        const res = await EXPORT(new NextRequest(`${BASE}/export`, { method: "POST" }), none)
        expect(res.status).toBe(200)
        expect(res.headers.get("cache-control")).toBe("no-store")
        expect((await res.json()).data.count).toBe(1)
    })

    it("export sem contas responde 409", async () => {
        mocks.exportAccounts.mockRejectedValue(new DomainError(409, "Não há contas no OpenCode para exportar", "OPENCODE_EXPORT_EMPTY"))
        const res = await EXPORT(new NextRequest(`${BASE}/export`, { method: "POST" }), none)
        expect(res.status).toBe(409)
        expect((await res.json()).code).toBe("OPENCODE_EXPORT_EMPTY")
    })

    it("preview e import validam o corpo sem ecoar os valores", async () => {
        const bad = await PREVIEW(new NextRequest(`${BASE}/import/preview`, json({ entries: [{ ...entry, value: { type: "key", key: "" } }, { ...entry, id: "", value: { type: "oauth", methodID: "m", refresh: "r-SEGREDO" } }] })), none)
        expect(bad.status).toBe(400)
        expect(JSON.stringify(await bad.json())).not.toContain("SEGREDO")
        expect((await IMPORT(new NextRequest(`${BASE}/import`, json({ entries: [] })), none)).status).toBe(400)
        expect(mocks.previewImport).not.toHaveBeenCalled()
        expect(mocks.importAccounts).not.toHaveBeenCalled()
    })

    it("preview e import repassam as contas ao serviço", async () => {
        mocks.previewImport.mockResolvedValue([{ key: 0, status: "new" }])
        const preview = await PREVIEW(new NextRequest(`${BASE}/import/preview`, json({ entries: [entry] })), none)
        expect(preview.status).toBe(200)
        expect(mocks.previewImport).toHaveBeenCalledWith([entry])
        mocks.importAccounts.mockResolvedValue({ created: 1, updated: 0, unchanged: 0, failed: [] })
        const imported = await IMPORT(new NextRequest(`${BASE}/import`, json({ entries: [entry] })), none)
        expect(imported.status).toBe(200)
        expect(mocks.importAccounts).toHaveBeenLastCalledWith([entry], [])
        await IMPORT(new NextRequest(`${BASE}/import`, json({ entries: [entry], renew: ["cred_a"] })), none)
        expect(mocks.importAccounts).toHaveBeenLastCalledWith([entry], ["cred_a"])
        const badRenew = await IMPORT(new NextRequest(`${BASE}/import`, json({ entries: [entry], renew: ["", 3] })), none)
        expect(badRenew.status).toBe(400)
        expect(JSON.stringify(await badRenew.json())).not.toContain("sk-SEGREDO")
        expect(JSON.stringify(await imported.json())).not.toContain("sk-SEGREDO")
    })

    it("falha parcial da importação volta 502 com as contas que falharam", async () => {
        const details = { created: 0, updated: 0, unchanged: 0, failed: [{ id: "cred_a", label: "Pessoal", message: "x" }] }
        mocks.importAccounts.mockRejectedValue(new DomainError(502, "1 conta não foi importada: x", "OPENCODE_IMPORT_FAILED", details))
        const res = await IMPORT(new NextRequest(`${BASE}/import`, json({ entries: [entry] })), none)
        expect(res.status).toBe(502)
        expect(await res.json()).toMatchObject({ code: "OPENCODE_IMPORT_FAILED", details })
    })
})
