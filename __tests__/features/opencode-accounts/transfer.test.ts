import { beforeEach, describe, expect, it, vi } from "vitest"
import type { CredentialEntry } from "@opencode/client"
import type { ExportedCredential } from "@/features/opencode-accounts/types"

const mocks = vi.hoisted(() => ({
    client: {
        integration: { list: vi.fn() },
        credential: { list: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn(), activate: vi.fn() },
        provider: { list: vi.fn() },
        rpc: { call: vi.fn() },
    },
    audit: vi.fn(),
    publish: vi.fn(),
    clearCache: vi.fn(),
    connection: vi.fn(),
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}))

vi.mock("@nandobfer/integracoes/modules/integrations/ia/ai/opencode", () => ({ getOpencodeConnection: mocks.connection }))
vi.mock("@nandobfer/integracoes/modules/integrations/ia/ai/opencode-client", () => ({ getOpencodeClient: vi.fn(async () => mocks.client) }))
vi.mock("@/lib/audit/record", () => ({ recordAudit: mocks.audit, AcaoAuditoria: { CRIAR: "CRIAR", ATUALIZAR: "ATUALIZAR", EXCLUIR: "EXCLUIR", EXECUTAR: "EXECUTAR", IMPORTAR: "IMPORTAR" } }))
vi.mock("@/lib/pusher/channels", () => ({ publishAppEvent: mocks.publish }))
vi.mock("@nandobfer/integracoes/modules/integrations/ia/ai/catalog", () => ({ clearAiCatalogCache: mocks.clearCache }))
vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(async () => undefined) }))
vi.mock("@/lib/logger", () => ({ loggerFor: () => mocks.log, logger: mocks.log }))

import { OPENCODE_ACCOUNTS_UPDATED_EVENT } from "@/features/opencode-accounts/constants"
import { exportAccounts, importAccounts, previewImport } from "@/features/opencode-accounts/server/transfer"

const SECRET = "sk-ant-NAO-PODE-VAZAR"
const NEW_SECRET = "sk-ant-NOVA-NAO-PODE-VAZAR"
const anthropic = { id: "anthropic", name: "Anthropic", methods: [{ type: "key" }], connections: [] }
const openai = { id: "openai", name: "OpenAI", methods: [{ id: "chatgpt", type: "oauth", label: "ChatGPT Plus/Pro" }], connections: [] }
const current: CredentialEntry = { id: "cred_a", integrationID: "anthropic", label: "Pessoal", active: true, value: { type: "key", key: SECRET } }
const fresh: ExportedCredential = { id: "cred_n", integrationID: "openai", label: "ChatGPT", active: true, value: { type: "oauth", methodID: "chatgpt", refresh: "r-SEGREDO", access: "a-SEGREDO", expires: 10 } }
const changed: ExportedCredential = { id: "cred_a", integrationID: "anthropic", label: "Pessoal", active: true, value: { type: "key", key: NEW_SECRET } }
const same: ExportedCredential = { ...changed, value: { type: "key", key: SECRET } }

let vault: CredentialEntry[]

beforeEach(() => {
    vi.clearAllMocks()
    vault = [current]
    mocks.connection.mockResolvedValue({ baseUrl: "http://oc", headers: {}, directory: "/repo" })
    mocks.client.integration.list.mockResolvedValue({ data: [anthropic, openai] })
    mocks.client.credential.list.mockImplementation(async () => vault.map((item) => ({ ...item })))
    mocks.client.credential.remove.mockImplementation(async ({ credentialID }: { credentialID: string }) => {
        vault = vault.filter((item) => item.id !== credentialID)
    })
    mocks.client.credential.create.mockImplementation(async (input: { id: string; integrationID: string; label?: string; value: CredentialEntry["value"]; activate?: boolean }) => {
        const entry = { id: input.id, integrationID: input.integrationID, label: input.label ?? "", active: Boolean(input.activate), value: input.value }
        vault.push(entry)
        return entry
    })
    mocks.client.rpc.call.mockRejectedValue({ _tag: "RpcError", type: "rpc.unavailable", message: "RPC not found" })
})

const serialized = () => JSON.stringify([mocks.audit.mock.calls, mocks.publish.mock.calls, mocks.log.info.mock.calls, mocks.log.warn.mock.calls, mocks.log.error.mock.calls])

describe("exportar contas do OpenCode", () => {
    it("devolve o JSON igual ao credential.list (o mesmo do opencode auth export) e audita sem segredos", async () => {
        const result = await exportAccounts()
        expect(JSON.parse(result.json)).toEqual([current])
        expect(result).toMatchObject({ count: 1, providers: ["anthropic"] })
        expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ acao: "EXECUTAR", depois: { operacao: "exportar", quantidade: 1, providers: ["anthropic"] } }))
        expect(serialized()).not.toContain(SECRET)
        expect(mocks.publish).not.toHaveBeenCalled()
    })

    it("sem contas responde 409 em vez de um JSON vazio", async () => {
        vault = []
        await expect(exportAccounts()).rejects.toMatchObject({ status: 409, code: "OPENCODE_EXPORT_EMPTY" })
        expect(mocks.audit).not.toHaveBeenCalled()
    })

    it("falha do OpenCode vira mensagem em pt-BR", async () => {
        mocks.client.credential.list.mockRejectedValue({ _tag: "UnauthorizedError" })
        await expect(exportAccounts()).rejects.toMatchObject({ status: 502, code: "OPENCODE_UNAUTHORIZED" })
    })
})

describe("importar contas no OpenCode", () => {
    it("a pré-visualização não grava nada", async () => {
        const items = await previewImport([fresh, changed, same])
        expect(items.map((item) => item.status)).toEqual(["new", "update", "duplicate"])
        expect(mocks.client.credential.create).not.toHaveBeenCalled()
        expect(mocks.client.credential.remove).not.toHaveBeenCalled()
        expect(JSON.stringify(items)).not.toContain(NEW_SECRET)
    })

    it("cria as novas com o id do arquivo e o activate do CLI; contas iguais não chamam a API", async () => {
        const result = await importAccounts([fresh, same])
        expect(result).toEqual({ created: 1, updated: 0, unchanged: 1, renewed: 0, renewFailed: [], renewDeferred: 0, failed: [] })
        expect(mocks.client.credential.create).toHaveBeenCalledTimes(1)
        expect(mocks.client.credential.create).toHaveBeenCalledWith({ id: "cred_n", integrationID: "openai", label: "ChatGPT", value: fresh.value, activate: true })
        expect(mocks.client.credential.remove).not.toHaveBeenCalled()
        expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ acao: "IMPORTAR", depois: { quantidade: 1, novas: 1, atualizadas: 0, renovadas: 0, renovacaoFalhou: 0, renovacaoAdiada: 0, falhas: 0, providers: ["openai"] } }))
        expect(mocks.publish).toHaveBeenCalledWith(OPENCODE_ACCOUNTS_UPDATED_EVENT, { integrationId: "openai" })
        expect(mocks.clearCache).toHaveBeenCalledTimes(1)
    })

    it("atualiza trocando a conta com o mesmo id, mantendo nome e ativa", async () => {
        const result = await importAccounts([changed])
        expect(result.updated).toBe(1)
        expect(mocks.client.credential.remove).toHaveBeenCalledWith({ credentialID: "cred_a" })
        expect(mocks.client.credential.create).toHaveBeenCalledWith({ id: "cred_a", integrationID: "anthropic", label: "Pessoal", value: changed.value, activate: true })
        expect(vault).toEqual([{ ...current, value: { type: "key", key: NEW_SECRET } }])
        expect(serialized()).not.toContain(NEW_SECRET)
        expect(serialized()).not.toContain(SECRET)
    })

    it("regressão: se a gravação da conta nova falha, a cópia anterior volta e a conta aparece nas falhas", async () => {
        mocks.client.credential.create.mockImplementationOnce(async () => {
            throw { _tag: "InvalidRequestError", message: "valor recusado" }
        })
        const error = await importAccounts([changed]).catch((reason: unknown) => reason)
        expect(error).toMatchObject({ status: 502, code: "OPENCODE_IMPORT_FAILED" })
        expect((error as { details: { failed: unknown[] } }).details.failed).toEqual([{ id: "cred_a", label: "Pessoal", message: "O OpenCode recusou o pedido: valor recusado" }])
        expect(vault).toEqual([current])
        expect(mocks.audit).not.toHaveBeenCalled()
    })

    describe("Renovar na importação", () => {
        const HOUR = 3_600_000
        const oauthCurrent: CredentialEntry = { id: "cred_o", integrationID: "openai", label: "ChatGPT", active: true, value: { type: "oauth", methodID: "chatgpt", refresh: "r-atual", access: "a-atual", expires: 100 } }
        const newer: ExportedCredential = { ...oauthCurrent, value: { type: "oauth", methodID: "chatgpt", refresh: "r-arquivo", access: "a-arquivo", expires: 500 } }
        const refreshCalls = () => mocks.client.rpc.call.mock.calls.map(([call]) => call as { method: string; input: Record<string, unknown> }).filter((call) => call.method === "refresh")

        /** Plugin 0.4.0: o `refresh` faz o "OpenCode" trocar o token no cofre e devolve só o vencimento. */
        const pluginRefreshes = (outcome: "ok" | "not_renewable" | "refresh_failed" | "stale") => {
            mocks.client.rpc.call.mockImplementation(async ({ method, input }: { method: string; input: Record<string, unknown> }) => {
                if (method !== "refresh") throw { _tag: "RpcError", type: "rpc.unavailable", message: "RPC not found" }
                const credentialID = String(input.credentialID)
                if (outcome === "not_renewable" || outcome === "refresh_failed") throw { _tag: "RpcError", type: outcome, message: "recusado" }
                const expires = outcome === "ok" ? Date.now() + HOUR : 1
                vault = vault.map((item) => (item.id === credentialID && item.value.type === "oauth" ? { ...item, value: { ...item.value, access: "a-renovado", expires } } : item))
                return { output: { credentialID, refreshed: outcome === "ok", expires } }
            })
        }

        it("conta nova é gravada vencida e renovada na hora pelo RPC refresh; a auditoria conta as renovadas sem valores", async () => {
            pluginRefreshes("ok")
            const result = await importAccounts([fresh], ["cred_n"])
            expect(result).toMatchObject({ created: 1, renewed: 1, renewFailed: [], renewDeferred: 0 })
            expect(mocks.client.credential.create).toHaveBeenCalledWith(expect.objectContaining({ id: "cred_n", value: { ...fresh.value, expires: 1 } }))
            expect(refreshCalls()).toEqual([expect.objectContaining({ rpcID: "nandobfer.opencode-multiaccount", input: { credentialID: "cred_n" } })])
            expect((vault.find((item) => item.id === "cred_n")!.value as { expires: number }).expires).toBeGreaterThan(Date.now())
            expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ depois: expect.objectContaining({ renovadas: 1, renovacaoFalhou: 0, renovacaoAdiada: 0 }) }))
            expect(serialized()).not.toContain("r-SEGREDO")
        })

        it("regressão: a OAuth mais nova continua Atualiza (classifica com o expires original); a troca vem antes do refresh", async () => {
            pluginRefreshes("ok")
            vault = [oauthCurrent]
            const result = await importAccounts([newer], ["cred_o"])
            expect(result).toMatchObject({ updated: 1, renewed: 1, unchanged: 0 })
            expect(mocks.client.credential.remove).toHaveBeenCalledWith({ credentialID: "cred_o" })
            expect(mocks.client.credential.create.mock.invocationCallOrder[0]!).toBeLessThan(mocks.client.rpc.call.mock.invocationCallOrder.at(-1)!)
            expect(vault[0]!.value).toMatchObject({ refresh: "r-arquivo", access: "a-renovado" })
        })

        it("conta que só renomearia vira troca para regravar vencida e renovar", async () => {
            pluginRefreshes("ok")
            vault = [oauthCurrent]
            const result = await importAccounts([{ ...oauthCurrent, label: "Nova etiqueta" }], ["cred_o"])
            expect(result).toMatchObject({ updated: 1, renewed: 1 })
            expect(mocks.client.credential.update).not.toHaveBeenCalled()
            expect(vault[0]).toMatchObject({ id: "cred_o", label: "Nova etiqueta", active: true })
        })

        it.each(["not_renewable", "refresh_failed", "stale"] as const)("renovação que falha (%s): conta importada com o token do arquivo, sem 502", async (outcome) => {
            pluginRefreshes(outcome)
            const result = await importAccounts([fresh], ["cred_n"])
            expect(result).toMatchObject({ created: 1, renewed: 0, renewDeferred: 0 })
            expect(result.renewFailed).toEqual([{ id: "cred_n", label: "ChatGPT", message: expect.stringMatching(/^Não foi possível renovar agora: .+\. A conta foi importada com o token do arquivo\.$/) }])
            expect(vault.find((item) => item.id === "cred_n")!.value).toEqual(fresh.value)
            expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ depois: expect.objectContaining({ renovadas: 0, renovacaoFalhou: 1 }) }))
            expect(serialized()).not.toContain("r-SEGREDO")
        })

        it("plugin sem o método refresh (ou ausente): fica vencida, renovação adiada e sem regravar", async () => {
            mocks.client.rpc.call.mockRejectedValue({ _tag: "RpcError", type: "rpc.method_not_found", message: "no method" })
            const result = await importAccounts([fresh, { ...fresh, id: "cred_m", value: { ...fresh.value, refresh: "r-outro", access: "a-outro" } as ExportedCredential["value"] }], ["cred_n", "cred_m"])
            expect(result).toMatchObject({ created: 2, renewed: 0, renewFailed: [], renewDeferred: 2 })
            expect(refreshCalls()).toHaveLength(1)
            expect(vault.find((item) => item.id === "cred_n")!.value).toEqual({ ...fresh.value, expires: 1 })
            expect(mocks.client.credential.remove).not.toHaveBeenCalled()
            expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ depois: expect.objectContaining({ renovacaoAdiada: 2 }) }))
        })

        it("conta cuja gravação falhou não é renovada; contas sem Renovar nunca chamam o refresh", async () => {
            pluginRefreshes("ok")
            mocks.client.credential.create.mockRejectedValueOnce({ _tag: "UnauthorizedError" })
            await expect(importAccounts([fresh], ["cred_n"])).rejects.toMatchObject({ code: "OPENCODE_IMPORT_FAILED" })
            expect(refreshCalls()).toEqual([])
            await importAccounts([{ ...fresh, id: "cred_z", value: { ...fresh.value, refresh: "r-z", access: "a-z" } as ExportedCredential["value"] }])
            expect(refreshCalls()).toEqual([])
        })

        it("ids de conta de chave ou que não será gravada são ignorados", async () => {
            pluginRefreshes("ok")
            vault = [oauthCurrent]
            const result = await importAccounts([changed, { ...oauthCurrent }], ["cred_a", "cred_o", "x"])
            expect(result).toMatchObject({ created: 1, unchanged: 1, renewed: 0 })
            expect(refreshCalls()).toEqual([])
            expect(vault.find((item) => item.id === "cred_o")!.value).toEqual(oauthCurrent.value)
        })
    })

    it("só o nome mudado renomeia sem remover nem recriar", async () => {
        const result = await importAccounts([{ ...same, label: "Renomeada" }])
        expect(result).toEqual({ created: 0, updated: 1, unchanged: 0, renewed: 0, renewFailed: [], renewDeferred: 0, failed: [] })
        expect(mocks.client.credential.update).toHaveBeenCalledWith({ credentialID: "cred_a", label: "Renomeada" })
        expect(mocks.client.credential.remove).not.toHaveBeenCalled()
        expect(mocks.client.credential.create).not.toHaveBeenCalled()
    })

    it("só contas iguais: nenhuma chamada de gravação, auditoria ou evento", async () => {
        const result = await importAccounts([same])
        expect(result).toEqual({ created: 0, updated: 0, unchanged: 1, renewed: 0, renewFailed: [], renewDeferred: 0, failed: [] })
        expect(mocks.client.credential.create).not.toHaveBeenCalled()
        expect(mocks.client.credential.update).not.toHaveBeenCalled()
        expect(mocks.audit).not.toHaveBeenCalled()
        expect(mocks.publish).not.toHaveBeenCalled()
        expect(mocks.clearCache).not.toHaveBeenCalled()
    })

    it("se nem a restauração passa, a falha diz que a conta anterior não voltou e a tela é avisada", async () => {
        mocks.client.credential.create.mockRejectedValue({ _tag: "InvalidRequestError", message: "fora do ar" })
        const error = await importAccounts([changed]).catch((reason: unknown) => reason)
        expect(error).toMatchObject({ status: 502, code: "OPENCODE_IMPORT_FAILED" })
        expect((error as { details: { failed: { message: string }[] } }).details.failed[0]!.message).toMatch(/não foi possível restaurar a conta anterior/)
        expect(mocks.client.credential.create).toHaveBeenCalledTimes(2)
        expect(mocks.log.error).toHaveBeenCalledWith({ action: "import.restore", credentialId: "cred_a" }, expect.any(String))
        expect(mocks.publish).toHaveBeenCalledWith(OPENCODE_ACCOUNTS_UPDATED_EVENT, { integrationId: "anthropic" })
        expect(serialized()).not.toContain(SECRET)
        expect(serialized()).not.toContain(NEW_SECRET)
    })

    it("uma conta que falha não interrompe as outras", async () => {
        mocks.client.credential.create.mockImplementationOnce(async () => {
            throw { _tag: "InvalidRequestError", message: "x" }
        })
        const second: ExportedCredential = { ...fresh, id: "cred_m", value: { ...fresh.value, refresh: "r-outra" } as ExportedCredential["value"] }
        const error = await importAccounts([fresh, second]).catch((reason: unknown) => reason)
        expect((error as { details: { created: number; failed: unknown[] } }).details).toMatchObject({ created: 1 })
        expect((error as { details: { failed: unknown[] } }).details.failed).toHaveLength(1)
        expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ depois: expect.objectContaining({ novas: 1, falhas: 1 }) }))
    })

    it("com o opencode-multiaccount, devolve a conta trocada à posição e às excluídas de antes", async () => {
        const other: CredentialEntry = { id: "cred_b", integrationID: "anthropic", label: "Trabalho", active: false, value: { type: "key", key: "sk-b" } }
        vault = [current, other]
        let state = { integrationID: "anthropic", configured: true, order: ["cred_b", "cred_a"], excluded: ["cred_b"], activeID: "cred_a", cooldowns: [] as unknown[] }
        const changedB: ExportedCredential = { ...other, value: { type: "key", key: "sk-b-nova" } }
        mocks.client.rpc.call.mockImplementation(async ({ method, input }: { method: string; input: Record<string, unknown> }) => {
            if (method === "state") return { output: { version: "0.3.0", integrations: [state] } }
            if (method === "setOrder") state = { ...state, order: input.order as string[] }
            if (method === "setSelected") state = { ...state, excluded: input.selected ? state.excluded.filter((id) => id !== input.credentialID) : [...state.excluded, input.credentialID as string] }
            return { output: state }
        })
        mocks.client.credential.remove.mockImplementation(async ({ credentialID }: { credentialID: string }) => {
            vault = vault.filter((item) => item.id !== credentialID)
            // O plugin esquece a conta removida; ao reaparecer, ela vai para o fim e em uso.
            state = { ...state, order: state.order.filter((id) => id !== credentialID), excluded: state.excluded.filter((id) => id !== credentialID) }
        })
        mocks.client.credential.create.mockImplementation(async (input: { id: string; integrationID: string; label?: string; value: CredentialEntry["value"]; activate?: boolean }) => {
            vault.push({ id: input.id, integrationID: input.integrationID, label: input.label ?? "", active: Boolean(input.activate), value: input.value })
            state = { ...state, order: [...state.order, input.id] }
        })
        await importAccounts([changedB])
        expect(state.order).toEqual(["cred_b", "cred_a"])
        expect(state.excluded).toEqual(["cred_b"])

        // Troca que falha e é restaurada: a cópia recriada também volta à posição e às excluídas de antes.
        const create = mocks.client.credential.create.getMockImplementation()!
        mocks.client.credential.create.mockImplementationOnce(async () => {
            throw { _tag: "InvalidRequestError", message: "x" }
        })
        mocks.client.credential.create.mockImplementation(create)
        const again: ExportedCredential = { ...other, value: { type: "key", key: "sk-b-outra" } }
        vault = vault.map((item) => (item.id === "cred_b" ? { ...item, value: { type: "key", key: "sk-b-nova" } } : item))
        await expect(importAccounts([again])).rejects.toMatchObject({ code: "OPENCODE_IMPORT_FAILED" })
        expect(state.order).toEqual(["cred_b", "cred_a"])
        expect(state.excluded).toEqual(["cred_b"])
    })
})
