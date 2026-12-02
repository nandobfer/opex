import { describe, expect, it } from "vitest"
import type { CredentialEntry } from "@opencode/client"
import { applyRenewal, classifyImport, describeJsonSyntaxError, formatTokenExpiry, isSelectable, parseExportJson, renewedValue, RENEW_EXPIRES_AT, sameAccount, summarizeImport } from "@/features/opencode-accounts/import-logic"
import type { ExportedCredential } from "@/features/opencode-accounts/types"

const key = (id: string, keyValue: string, overrides: Partial<ExportedCredential> = {}): ExportedCredential => ({ id, integrationID: "anthropic", label: id, active: false, value: { type: "key", key: keyValue }, ...overrides })
const oauth = (id: string, expires: number, overrides: Partial<ExportedCredential> = {}, metadata?: Record<string, string>): ExportedCredential => ({
    id,
    integrationID: "openai",
    label: id,
    active: false,
    value: { type: "oauth", methodID: "chatgpt", refresh: `r-${id}`, access: `a-${expires}`, expires, ...(metadata ? { metadata } : {}) },
    ...overrides,
})
const integrations = [
    { id: "anthropic", name: "Anthropic" },
    { id: "openai", name: "OpenAI", methodLabels: { chatgpt: "ChatGPT Plus/Pro" } },
]

describe("leitura do JSON do opencode auth export", () => {
    it("aceita o formato real (chave e OAuth com metadados)", () => {
        const text = JSON.stringify([key("cred_a", "sk-1"), oauth("cred_b", 10, {}, { accountID: "acc-1" })], null, 2)
        const result = parseExportJson(text)
        expect(result.ok).toBe(true)
        if (result.ok) expect(result.entries.map((entry) => entry.id)).toEqual(["cred_a", "cred_b"])
    })

    it("JSON malformado diz a linha e a coluna", () => {
        const result = parseExportJson('[\n  { "id": "x",\n  }\n]')
        expect(result.ok).toBe(false)
        if (!result.ok) expect(result.errors[0]!.message).toMatch(/JSON inválido na linha \d+, coluna \d+|JSON incompleto/)
        expect(describeJsonSyntaxError("[1,", new SyntaxError("Unexpected token } in JSON at position 2"))).toBe("JSON inválido na linha 1, coluna 3")
    })

    it("item inválido aponta o caminho, em pt-BR", () => {
        const result = parseExportJson(JSON.stringify([key("cred_a", "sk-1"), { id: "cred_b", integrationID: "anthropic", label: "B", active: false, value: { type: "key" } }]))
        expect(result.ok).toBe(false)
        if (!result.ok) expect(result.errors).toContainEqual({ path: "[1].value.key", message: "Informe a chave" })
    })

    it("objeto no lugar da lista e tipo desconhecido são recusados", () => {
        const notList = parseExportJson('{"id":"x"}')
        expect(notList.ok).toBe(false)
        if (!notList.ok) expect(notList.errors[0]!.message).toMatch(/lista de contas/)
        const weird = parseExportJson(JSON.stringify([{ id: "x", integrationID: "y", label: "", active: false, value: { type: "magic" } }]))
        expect(weird.ok).toBe(false)
        if (!weird.ok) expect(weird.errors[0]!.message).toMatch(/Tipo de credencial desconhecido/)
    })

    it("lista vazia é válida (o diálogo mostra o estado vazio) e texto vazio pede o JSON", () => {
        expect(parseExportJson("[]")).toEqual({ ok: true, entries: [] })
        expect(parseExportJson("  ").ok).toBe(false)
    })

    it("acima do limite de contas é recusado", () => {
        const many = Array.from({ length: 501 }, (_, index) => key(`c${index}`, `k${index}`))
        expect(parseExportJson(JSON.stringify(many)).ok).toBe(false)
    })
})

describe("comparação com as contas do OpenCode", () => {
    const current: CredentialEntry[] = [
        { id: "cred_a", integrationID: "anthropic", label: "Pessoal", active: true, value: { type: "key", key: "sk-1" } },
        { id: "cred_o", integrationID: "openai", label: "ChatGPT", active: true, value: { type: "oauth", methodID: "chatgpt", refresh: "r-old", access: "a", expires: 100, metadata: { accountID: "acc-1" } } },
    ]

    it("conta nova, igual pelo id e igual pelo conteúdo com outro nome (não duplica)", () => {
        const items = classifyImport([key("cred_new", "sk-2"), key("cred_a", "sk-1", { label: "Pessoal" }), key("cred_other", "sk-1", { label: "Outro nome" })], current, integrations)
        expect(items.map((item) => item.item.status)).toEqual(["new", "unchanged", "duplicate"])
        const alone = classifyImport([key("cred_other", "sk-1", { label: "Outro nome" })], current, integrations)[0]!
        expect(alone.item).toMatchObject({ status: "unchanged", existingLabel: "Pessoal" })
        expect(alone.action.kind).toBe("none")
    })

    it("mesma chave com outro id e outro nome mantém o nome atual", () => {
        const [item] = classifyImport([key("cred_x", "sk-1", { label: "Importada" })], current, integrations)
        expect(item!.item.existingLabel).toBe("Pessoal")
        expect(item!.item.status).toBe("unchanged")
    })

    it("chave diferente com o mesmo id atualiza; só o nome mudado renomeia", () => {
        const [changed, renamed] = classifyImport([key("cred_a", "sk-NOVA", { label: "Pessoal" })], current, integrations).concat(classifyImport([key("cred_a", "sk-1", { label: "Renomeada" })], current, integrations))
        expect(changed!.item).toMatchObject({ status: "update", changes: ["chave"] })
        expect(changed!.action).toMatchObject({ kind: "replace", label: "Pessoal" })
        expect(renamed!.item).toMatchObject({ status: "update", changes: ["nome"] })
        expect(renamed!.action).toMatchObject({ kind: "rename", label: "Renomeada" })
    })

    it("OAuth casa pelo accountID; o mais recente vence (D3)", () => {
        const older = classifyImport([oauth("cred_z", 50, {}, { accountID: "acc-1" })], current, integrations)[0]!
        expect(older.item.status).toBe("unchanged")
        expect(older.item.note).toMatch(/mais recente/)
        const newer = classifyImport([oauth("cred_z", 500, {}, { accountID: "acc-1" })], current, integrations)[0]!
        expect(newer.item).toMatchObject({ status: "update", changes: ["tokens"], existingLabel: "ChatGPT", methodLabel: "ChatGPT Plus/Pro", providerName: "OpenAI" })
        expect(newer.action).toMatchObject({ kind: "replace", label: "ChatGPT" })
        if (newer.action.kind === "replace") expect(newer.action.target.id).toBe("cred_o")
    })

    it("OAuth sem accountID e com refresh vazio não casa por token vazio; usa o access como reserva", () => {
        const empty = (id: string, access: string): ExportedCredential => ({ id, integrationID: "openai", label: id, active: false, value: { type: "oauth", methodID: "chatgpt", refresh: "", access, expires: 10 } })
        expect(classifyImport([empty("o1", "a-1"), empty("o2", "a-2")], [], integrations).map((item) => item.item.status)).toEqual(["new", "new"])
        expect(classifyImport([empty("o1", "a-1"), empty("o2", "a-1")], [], integrations).map((item) => item.item.status)).toEqual(["new", "duplicate"])
        expect(sameAccount(empty("x", "").value, empty("y", "").value)).toBe(false)
        const vault: CredentialEntry[] = [{ id: "cred_v", integrationID: "openai", label: "V", active: true, value: { type: "oauth", methodID: "chatgpt", refresh: "", access: "a-outra", expires: 1 } }]
        expect(classifyImport([empty("o1", "a-1")], vault, integrations)[0]!.action.kind).toBe("create")
    })

    it("id de uma conta de outro provider não é importável e conta como bloqueada", () => {
        const [item] = classifyImport([key("cred_o", "sk-z")], current, integrations)
        expect(item!.item.status).toBe("id_conflict")
        expect(item!.action.kind).toBe("none")
        expect(summarizeImport([item!.item], new Set([item!.item.key]))).toMatchObject({ unchanged: 0, blocked: 1, selected: 0 })
    })

    it("OAuth que não expira (expires 0) com tokens novos atualiza, em vez de ficar Sem alteração", () => {
        const vault: CredentialEntry[] = [{ id: "cred_g", integrationID: "openai", label: "Copilot", active: true, value: { type: "oauth", methodID: "chatgpt", refresh: "r-velho", access: "a-velho", expires: 0, metadata: { accountID: "acc-g" } } }]
        const incoming = oauth("cred_g", 0, { label: "Copilot" }, { accountID: "acc-g" })
        const [item] = classifyImport([incoming], vault, integrations)
        expect(item!.item).toMatchObject({ status: "update", changes: ["tokens"], note: null })
        // Mesmos tokens com expires 0 continuam Sem alteração.
        const [same] = classifyImport([{ ...incoming, value: vault[0]!.value as ExportedCredential["value"] }], vault, integrations)
        expect(same!.item.status).toBe("unchanged")
    })

    it("OAuth de outra conta (outro accountID) é nova", () => {
        expect(classifyImport([oauth("cred_z", 500, {}, { accountID: "acc-2" })], current, integrations)[0]!.item.status).toBe("new")
    })

    it("provider desconhecido não é importável; provider com contas no cofre continua conhecido", () => {
        const [unknown] = classifyImport([key("c1", "k", { integrationID: "nada" })], current, integrations)
        expect(unknown!.item.status).toBe("unknown_provider")
        const [orphan] = classifyImport([key("c2", "k", { integrationID: "mcp-x" })], [...current, { id: "m", integrationID: "mcp-x", label: "", active: true, value: { type: "key", key: "z" } }], integrations)
        expect(orphan!.item.status).toBe("new")
    })

    it("ativa como o CLI: só a primeira marcada ativa de um provider sem contas", () => {
        const items = classifyImport([key("a1", "k1", { integrationID: "openai", active: true }), key("a2", "k2", { integrationID: "openai", active: true }), key("a3", "k3", { active: true })], [], integrations)
        expect(items.map((item) => item.action)).toEqual([
            { kind: "create", activate: true },
            { kind: "create", activate: false },
            { kind: "create", activate: true },
        ])
        const withAccounts = classifyImport([key("b1", "kb", { active: true })], current, integrations)
        expect(withAccounts[0]!.action).toEqual({ kind: "create", activate: false })
    })

    it("o DTO nunca carrega o valor da credencial", () => {
        const items = classifyImport([key("cred_a", "sk-SEGREDO-NOVO"), oauth("cred_q", 999)], current, integrations)
        const dto = JSON.stringify(items.map((item) => item.item))
        expect(dto).not.toContain("sk-SEGREDO-NOVO")
        expect(dto).not.toContain("r-cred_q")
        expect(dto).not.toContain("sk-1")
    })

    it("sameAccount compara só dentro do mesmo tipo e método", () => {
        expect(sameAccount({ type: "key", key: "a" }, { type: "key", key: "a" })).toBe(true)
        expect(sameAccount({ type: "external", methodID: "m", metadata: { a: 1, b: 2 } }, { type: "external", methodID: "m", metadata: { b: 2, a: 1 } })).toBe(true)
        expect(sameAccount({ type: "oauth", methodID: "x", refresh: "r", access: "a", expires: 1 }, { type: "oauth", methodID: "y", refresh: "r", access: "a", expires: 1 })).toBe(false)
    })
})

describe("resumo e seleção da importação", () => {
    const items = [
        { key: 0, status: "new" as const },
        { key: 1, status: "new" as const },
        { key: 2, status: "update" as const },
        { key: 3, status: "unchanged" as const },
        { key: 4, status: "duplicate" as const },
    ]

    it("só Nova e Atualiza podem ser marcadas", () => {
        expect(["new", "update", "unchanged", "unknown_provider", "duplicate", "id_conflict"].map((status) => isSelectable(status as never))).toEqual([true, true, false, false, false, false])
    })

    it("conta por situação e pelas marcadas, ignorando não importáveis marcadas por engano", () => {
        expect(summarizeImport(items, new Set())).toEqual({ new: 2, update: 1, unchanged: 1, blocked: 1, selected: 0, selectedNew: 0, selectedUpdate: 0 })
        expect(summarizeImport(items, new Set([0, 2, 3, 4]))).toEqual({ new: 2, update: 1, unchanged: 1, blocked: 1, selected: 2, selectedNew: 1, selectedUpdate: 1 })
    })
})

describe("vencimento e renovação do token", () => {
    const NOW = Date.UTC(2026, 11, 2, 12, 0, 0)

    it("renewedValue grava expires 1 (vencido, e não 0 que é 'não expira') e mantém o resto", () => {
        const value = oauth("c", 999).value
        expect(renewedValue(value)).toEqual({ ...value, expires: 1 })
        expect(RENEW_EXPIRES_AT).not.toBe(0)
        expect(renewedValue({ type: "key", key: "k" })).toEqual({ type: "key", key: "k" })
    })

    it("formatTokenExpiry: futuro, vencido e não expira", () => {
        expect(formatTokenExpiry(NOW + 3 * 86_400_000, NOW)).toEqual({ text: expect.stringMatching(/^expira em \d{2}\/\d{2} às \d{2}:\d{2} \(em 3 dias\)$/), expired: false })
        expect(formatTokenExpiry(NOW - 2 * 3_600_000, NOW)).toEqual({ text: "venceu há 2 horas", expired: true })
        expect(formatTokenExpiry(0, NOW)).toEqual({ text: "não expira", expired: false })
        expect(formatTokenExpiry(1_764_680_000_000_000_000, NOW)).toEqual({ text: "data inválida", expired: false })
    })

    it("expires fora do alcance de uma data (ex.: em nanossegundos) ou negativo é recusado na leitura", () => {
        const nanos = parseExportJson(JSON.stringify([oauth("c", 1_764_680_000_000_000_000)]))
        expect(nanos.ok).toBe(false)
        if (!nanos.ok) expect(nanos.errors[0]).toEqual({ path: "[0].value.expires", message: "A validade (expires) precisa estar em milissegundos" })
        expect(parseExportJson(JSON.stringify([oauth("c", -5)])).ok).toBe(false)
    })

    it("renovável só OAuth com refresh e que expira; o DTO traz os vencimentos", () => {
        const current: CredentialEntry[] = [{ id: "cred_o", integrationID: "openai", label: "Atual", active: true, value: { type: "oauth", methodID: "chatgpt", refresh: "r-x", access: "a", expires: 100, metadata: { accountID: "acc-1" } } }]
        const [matched, noRefresh, never, keyItem] = classifyImport(
            [
                oauth("cred_z", 500, {}, { accountID: "acc-1" }),
                { ...oauth("cred_r", 600), value: { ...(oauth("cred_r", 600).value as object), refresh: "" } as ExportedCredential["value"] },
                oauth("cred_n", 0),
                key("cred_k", "sk"),
            ],
            current,
            integrations,
        )
        expect(matched!.item).toMatchObject({ expiresAt: 500, currentExpiresAt: 100, renewable: true })
        expect(noRefresh!.item).toMatchObject({ renewable: false, currentExpiresAt: null })
        expect(never!.item).toMatchObject({ expiresAt: 0, renewable: false })
        expect(keyItem!.item).toMatchObject({ expiresAt: null, currentExpiresAt: null, renewable: false })
    })

    it("applyRenewal vence o token só das OAuth renováveis que vão ser gravadas; renomear vira troca", () => {
        const current: CredentialEntry[] = [{ id: "cred_o", integrationID: "openai", label: "Atual", active: false, value: oauth("cred_o", 500).value as CredentialEntry["value"] }]
        const items = classifyImport([oauth("cred_new", 900), oauth("cred_o", 500, { label: "Renomeada" }), key("cred_k", "sk")], current, integrations)
        expect(items[1]!.action.kind).toBe("rename")
        const result = applyRenewal(items, ["cred_new", "cred_o", "cred_k", "nada"])
        expect(result.renewed).toEqual(new Set([0, 1]))
        expect(result.ignored).toBe(2)
        expect(result.items[0]!.entry.value).toMatchObject({ expires: 1 })
        expect(result.items[1]!.action).toMatchObject({ kind: "replace", label: "Renomeada" })
        expect(result.items[1]!.entry.value).toMatchObject({ expires: 1 })
        expect(result.items[2]).toBe(items[2])
    })
})
