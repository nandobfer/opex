import { z } from "zod"
import {
    budgetedSearchResult,
    cachedSchema,
    DYNAMIC_SEARCH_LIMIT,
    dynamicToolsPromptBlock,
    NOTHING_FOUND,
    oneLineSummary,
    SCHEMA_MAX_PARTS,
    schemaByNameResult,
    searchTools,
    withReadableParts,
    type DynamicDomain,
    type DynamicSearchResult,
    type DynamicSearchResultHit,
    type DynamicToolEntry,
} from "@nandobfer/integracoes/modules/integrations/ia/ai/dynamic-tools/index"
import { OPEX_TOOL_GROUP_LABELS, OPEX_TOOL_GROUPS } from "../constants"
import { OPEX_META_TOOL_INFO, OPEX_TOOL_EXECUTE, OPEX_TOOL_SEARCH, isOpexMetaTool } from "../dynamic-tools"
import { OpexToolError, type OpexTool } from "./tools/define"

/**
 * Ponte do Agente Opex com o núcleo genérico de ferramentas sob demanda (OPE-267, padrão da ZC-91 do Zaturno).
 *
 * Lista FIXA com ferramenta-proxy: o provedor recebe sempre o núcleo mais `ferramentas_buscar` e
 * `ferramenta_executar`, na mesma ordem, em toda etapa e em todo turno. A busca devolve o esquema de entrada e a proxy
 * executa pelo nome qualquer ferramenta do POOL do turno — que já chega filtrado pela política (desligadas pelo dono,
 * catálogo do cliente no portal, liberadas ao rotineiro). Nome desconhecido, desligado ou proibido recebe o mesmo erro.
 *
 * A execução da ferramenta real NÃO é feita aqui: o runtime do chat (`runOpexTool`) e o motor dos rotineiros
 * (`runRoutineTool`) resolvem a chamada por `prepareCall` e executam pelo mesmo caminho da chamada nativa.
 */

export const TOOL_UNAVAILABLE_TEXT = "TOOL_UNAVAILABLE: ferramenta não encontrada ou indisponível para você."

const OWNER_CORE_DESCRIPTION = "contexto do app, documentação, arquivos do chat, memória própria e skills"

/** Grupos do registro do dono que ficam no núcleo (D2); a memória própria e as skills entram pelo próprio turno. */
export const OPEX_CORE_GROUPS: ReadonlySet<string> = new Set(["context", "docs", "files"])

export interface OpexDynamicServer {
    id: string
    slug: string
    name: string
    description?: string | null
}

export interface OpexDynamicCatalog {
    /** Ordem fixa dos grupos no catálogo das instruções (cache de prompt). */
    order: readonly string[]
    labels: Readonly<Record<string, { label: string; description: string }>>
}

export const OWNER_DYNAMIC_CATALOG: OpexDynamicCatalog = { order: OPEX_TOOL_GROUPS, labels: OPEX_TOOL_GROUP_LABELS }

export interface OpexDynamicTurnInput {
    /** Ferramentas enviadas direto ao provedor, na ordem em que vão (sem as meta-ferramentas). */
    core: readonly OpexTool[]
    /** Ferramentas alcançáveis pela proxy (já filtradas pela política do turno; as do núcleo são ignoradas). */
    pool: readonly OpexTool[]
    servers?: readonly OpexDynamicServer[]
    catalog?: OpexDynamicCatalog
    coreDescription?: string
    /** Esquema de uma ferramenta de MCP cujo retrato não tem o esquema (conexão do turno). */
    loadSchema?: (tool: OpexTool) => Promise<Record<string, unknown> | null>
    /**
     * Revalida o acesso à ferramenta real antes de entregar o esquema dela (busca, `INVALID_INPUT`) ou aceitar a
     * chamada (portal: o dono pode retirar o acesso no meio do turno). Falhou = ferramenta indisponível.
     */
    authorize?: (tool: OpexTool) => Promise<void>
}

/** Chamada da proxy já resolvida: a ferramenta REAL com a entrada, ou o que volta ao modelo. */
export type OpexProxyCall = { ok: true; tool: OpexTool; args: Record<string, unknown> } | { ok: false; code: "TOOL_UNAVAILABLE" | "INVALID_INPUT"; output: unknown }

export interface OpexDynamicStats {
    buscas: number
    execucoes: number
    execucoesInvalidas: number
}

export interface OpexDynamicTurn {
    /** Núcleo + meta-ferramentas, na ordem fixa em que vão ao provedor. */
    tools: OpexTool[]
    /** Só as duas meta-ferramentas. */
    metaTools: OpexTool[]
    domains: DynamicDomain[]
    promptBlock: string
    /** Ferramenta real do pool pelo nome (proxy), ou `null`. */
    resolve(name: unknown): OpexTool | null
    /** Confere `{ nome, entrada }` da proxy contra a ferramenta real. */
    prepareCall(input: unknown): Promise<OpexProxyCall>
    stats(): OpexDynamicStats
}

/** JSON Schema de uma ferramenta do app (Zod 4), guardado por processo; plugins não entram no cache (mudam sem deploy). */
export function opexToolJsonSchema(tool: OpexTool): Record<string, unknown> {
    if (tool.inputJsonSchema) return tool.inputJsonSchema
    const convert = () => z.toJSONSchema(tool.input, { io: "input", unrepresentable: "any" }) as Record<string, unknown>
    return tool.group === "plugin-tools" ? convert() : cachedSchema(`opex:${tool.name}`, convert)
}

const domainOf = (tool: OpexTool, servers: ReadonlyMap<string, OpexDynamicServer>) => {
    const server = tool.mcpServerId ? servers.get(tool.mcpServerId) : undefined
    return server ? `mcp:${server.slug}` : tool.group
}

/** Entradas da busca (sem esquema). */
export function opexDynamicEntries(tools: readonly OpexTool[], servers: readonly OpexDynamicServer[] = [], catalog: OpexDynamicCatalog = OWNER_DYNAMIC_CATALOG): DynamicToolEntry[] {
    const byId = new Map(servers.map((server) => [server.id, server]))
    return tools.map((tool) => {
        const domain = domainOf(tool, byId)
        const server = tool.mcpServerId ? byId.get(tool.mcpServerId) : undefined
        const description = tool.description.replace(/^\[[^\]]*\]\s*/, "")
        return { name: tool.name, title: tool.label, summary: oneLineSummary(description), description, domain, domainLabel: server?.name ?? catalog.labels[domain]?.label ?? domain, risk: tool.risk }
    })
}

/** Catálogo do prompt: ordem fixa dos grupos, depois os MCPs por identificador; grupos fora da ordem, por nome, no fim. */
export function opexDynamicDomains(tools: readonly OpexTool[], servers: readonly OpexDynamicServer[] = [], catalog: OpexDynamicCatalog = OWNER_DYNAMIC_CATALOG): DynamicDomain[] {
    const byId = new Map(servers.map((server) => [server.id, server]))
    const counts = new Map<string, number>()
    for (const tool of tools) counts.set(domainOf(tool, byId), (counts.get(domainOf(tool, byId)) ?? 0) + 1)
    const known = catalog.order.filter((id) => counts.has(id)).map((id) => ({ id, label: catalog.labels[id]?.label ?? id, summary: catalog.labels[id]?.description ?? "", count: counts.get(id)! }))
    const mcp = [...servers]
        .sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
        .filter((server) => counts.has(`mcp:${server.slug}`))
        .map((server) => ({ id: `mcp:${server.slug}`, label: server.name, summary: (server.description || "serviço conectado pelo dono").replace(/\s+/g, " ").slice(0, 160), count: counts.get(`mcp:${server.slug}`)! }))
    const listed = new Set([...known, ...mcp].map((domain) => domain.id))
    const rest = [...counts.keys()]
        .filter((id) => !listed.has(id))
        .sort()
        .map((id) => ({ id, label: catalog.labels[id]?.label ?? id, summary: catalog.labels[id]?.description ?? "", count: counts.get(id)! }))
    return [...known, ...mcp, ...rest]
}

const searchInput = z.object({
    consulta: z.string().trim().min(2).max(200).optional().describe('O que a pessoa pediu, em poucas palavras (ex.: "criar tarefa", "logs do ambiente")'),
    grupo: z.string().trim().min(2).max(80).optional().describe("Grupo do catálogo para restringir a busca (opcional)"),
    nome: z.string().trim().min(1).max(200).optional().describe("Nome exato de uma ferramenta, para ler o esquema dela (inteiro ou por partes)"),
    parte: z.number().int().min(1).max(SCHEMA_MAX_PARTS).optional().describe("Parte do esquema a ler, quando a busca pelo nome avisar que ele vem em partes"),
})

const executeInput = z.object({
    nome: z.string().trim().min(1).max(200).describe("Nome exato da ferramenta, vindo da busca"),
    entrada: z.record(z.string(), z.unknown()).describe("Entrada da ferramenta, seguindo o esquema devolvido pela busca"),
})

const metaInfo = (name: string) => OPEX_META_TOOL_INFO.find((item) => item.name === name)!

/** A meta-ferramenta de execução só é executada pelo runtime (`prepareCall` + caminho da chamada nativa). */
const PROXY_RUNTIME_ONLY = "ferramenta_executar só roda pelo runtime do turno"

export function createOpexDynamicTurn(input: OpexDynamicTurnInput): OpexDynamicTurn {
    const catalog = input.catalog ?? OWNER_DYNAMIC_CATALOG
    const servers = input.servers ?? []
    const coreNames = new Set(input.core.map((tool) => tool.name))
    const pool = new Map(input.pool.filter((tool) => !coreNames.has(tool.name) && !isOpexMetaTool(tool.name)).map((tool) => [tool.name, tool]))
    const entries = opexDynamicEntries([...pool.values()], servers, catalog)
    const entryOf = new Map(entries.map((entry) => [entry.name, entry]))
    const stats: OpexDynamicStats = { buscas: 0, execucoes: 0, execucoesInvalidas: 0 }

    const schemaOf = async (tool: OpexTool): Promise<Record<string, unknown> | null> => {
        try {
            if (tool.mcpServerId && !tool.inputJsonSchema) return (await input.loadSchema?.(tool)) ?? null
            return opexToolJsonSchema(tool)
        } catch {
            return null
        }
    }

    const resolve = (name: unknown): OpexTool | null => (typeof name === "string" ? (pool.get(name) ?? null) : null)
    const allowed = async (tool: OpexTool): Promise<boolean> => {
        if (!input.authorize) return true
        try {
            await input.authorize(tool)
            return true
        } catch {
            return false
        }
    }

    const prepareCall = async (raw: unknown): Promise<OpexProxyCall> => {
        stats.execucoes++
        const args = (raw && typeof raw === "object" ? raw : {}) as { nome?: unknown; entrada?: unknown }
        const found = resolve(args.nome)
        const tool = found && (await allowed(found)) ? found : null
        if (!tool) {
            stats.execucoesInvalidas++
            return { ok: false, code: "TOOL_UNAVAILABLE", output: { erro: TOOL_UNAVAILABLE_TEXT } }
        }
        const entrada = args.entrada ?? {}
        const invalid = async (campos: { campo: string; mensagem: string }[]): Promise<OpexProxyCall> => {
            stats.execucoesInvalidas++
            const esquema = await schemaOf(tool)
            // A leitura do esquema pode abrir o MCP e demorar: o acesso é conferido de novo antes de devolver.
            if (!(await allowed(tool))) return { ok: false, code: "TOOL_UNAVAILABLE", output: { erro: TOOL_UNAVAILABLE_TEXT } }
            return { ok: false, code: "INVALID_INPUT", output: { erro: "INVALID_INPUT", campos, esquema } }
        }
        if (typeof entrada !== "object" || entrada === null || Array.isArray(entrada)) return invalid([{ campo: "entrada", mensagem: "a entrada precisa ser um objeto" }])
        // Ferramentas de MCP não têm Zod próprio: o servidor externo valida (o erro volta como erro do MCP).
        if (!tool.mcpServerId) {
            const parsed = tool.input.safeParse(entrada)
            if (!parsed.success) return invalid(parsed.error.issues.map((issue) => ({ campo: issue.path.join(".") || "entrada", mensagem: issue.message })))
        }
        return { ok: true, tool, args: entrada as Record<string, unknown> }
    }

    const hitBase = (tool: OpexTool) => {
        const entry = entryOf.get(tool.name)!
        return { nome: tool.name, titulo: entry.title, resumo: entry.summary, risco: entry.risk }
    }

    const search = async (args: z.infer<typeof searchInput>): Promise<DynamicSearchResult> => {
        stats.buscas++
        if (args.nome?.trim()) {
            const found = resolve(args.nome.trim())
            const tool = found && (await allowed(found)) ? found : null
            const esquema = tool ? await schemaOf(tool) : null
            // Revalida depois da leitura do esquema (que pode esperar o MCP): acesso retirado no meio não entrega nada.
            if (!tool || !esquema || !(await allowed(tool))) return { encontradas: [], aviso: NOTHING_FOUND }
            return schemaByNameResult(hitBase(tool), esquema, args.parte ?? 1)
        }
        if (!args.consulta?.trim()) return { encontradas: [], aviso: "Informe a consulta (o que a pessoa pediu) ou o nome exato da ferramenta." }
        const hits = searchTools(entries, { consulta: args.consulta, dominio: args.grupo ?? null, limite: DYNAMIC_SEARCH_LIMIT * 2 })
        const found: DynamicSearchResultHit[] = []
        const schemas = new Map<string, Record<string, unknown>>()
        for (const hit of hits) {
            if (found.length >= DYNAMIC_SEARCH_LIMIT) break
            const tool = pool.get(hit.name)!
            if (!(await allowed(tool))) continue
            const esquema = await schemaOf(tool)
            if (!esquema) continue
            schemas.set(tool.name, esquema)
            found.push({ nome: hit.name, titulo: hit.title, resumo: hit.summary, risco: hit.risk, esquema })
        }
        // Revalida cada resultado logo antes de devolver: o acesso pode ter sido retirado enquanto os esquemas eram lidos.
        const stillAllowed = await Promise.all(found.map(async (hit) => allowed(pool.get(hit.nome)!)))
        const visible = found.filter((_, index) => stillAllowed[index])
        if (!visible.length) return { encontradas: [], aviso: NOTHING_FOUND }
        return withReadableParts(budgetedSearchResult(visible), (name) => schemas.get(name) ?? null)
    }

    const searchTool: OpexTool = {
        name: OPEX_TOOL_SEARCH,
        group: "context",
        label: metaInfo(OPEX_TOOL_SEARCH).label,
        description:
            "Busca, entre as ferramentas que você pode usar e que não estão na lista direta, as que atendem ao pedido. Devolve nome, título, resumo, risco e o esquema de entrada de cada uma (até 6). Com { nome } (e { nome, parte }), lê o esquema de uma ferramenta pelo nome.",
        risk: "read",
        input: searchInput as z.ZodType<unknown>,
        execute: async (raw) => search(searchInput.parse(raw)),
    }
    const executeTool: OpexTool = {
        name: OPEX_TOOL_EXECUTE,
        group: "context",
        label: metaInfo(OPEX_TOOL_EXECUTE).label,
        description:
            "Executa uma ferramenta encontrada por ferramentas_buscar: { nome, entrada }, com o nome exato e a entrada seguindo o esquema. A ferramenta executada segue as mesmas regras de confirmação dela. Se voltar INVALID_INPUT, corrija os campos indicados.",
        risk: "read",
        input: executeInput as z.ZodType<unknown>,
        execute: async () => {
            throw new OpexToolError(PROXY_RUNTIME_ONLY)
        },
    }
    const metaTools = [searchTool, executeTool]
    const domains = opexDynamicDomains([...pool.values()], servers, catalog)
    return {
        tools: [...input.core.filter((tool) => !isOpexMetaTool(tool.name)), ...metaTools],
        metaTools,
        domains,
        promptBlock: dynamicToolsPromptBlock({ domains, coreDescription: input.coreDescription ?? OWNER_CORE_DESCRIPTION, searchTool: OPEX_TOOL_SEARCH, executeTool: OPEX_TOOL_EXECUTE }),
        resolve,
        prepareCall,
        stats: () => ({ ...stats }),
    }
}

/**
 * Ferramenta REAL de uma chamada (D7): na proxy, a do `entrada.nome` com a entrada interna; nas demais, a própria.
 * `find` resolve o nome no turno (registro, MCPs, memória, skills).
 */
export function realToolCall(toolName: string, input: unknown, find: (name: string) => OpexTool | undefined): { name: string; tool: OpexTool | undefined; input: unknown } {
    if (toolName === OPEX_TOOL_EXECUTE && input && typeof input === "object") {
        const { nome, entrada } = input as { nome?: unknown; entrada?: unknown }
        if (typeof nome === "string" && nome) return { name: nome, tool: find(nome), input: entrada ?? {} }
    }
    return { name: toolName, tool: find(toolName), input }
}

/**
 * Entrada da chamada sem segredos (D7), inclusive na proxy: a `entrada` passa pelo `redact` da ferramenta real; nome
 * fora do turno não tem como ser conferido e a entrada vai vazia. A `entrada` da proxy não passou pelo esquema real
 * (o provedor só confere o envelope): a máscara é estrita — entrada que não valida numa ferramenta com `redact` não sai.
 */
export function redactCallInput(
    toolName: string,
    input: unknown,
    find: (name: string) => OpexTool | undefined,
    redact: (tool: OpexTool | undefined, input: unknown, options?: { strict?: boolean }) => unknown,
): unknown {
    if (toolName !== OPEX_TOOL_EXECUTE) return redact(find(toolName), input)
    const call = realToolCall(toolName, input, find)
    // Envelope sem `nome` válido: o destino não tem como ser conferido e nada da entrada sai.
    if (call.name === toolName) return {}
    return { nome: call.name, entrada: call.tool ? redact(call.tool, call.input, { strict: true }) : {} }
}

/** Texto do erro de uma chamada da proxy: o erro de validação da SDK repete a entrada recebida e nunca sai. */
export const PROXY_CALL_ERROR_TEXT = "Chamada inválida de ferramenta_executar: informe { nome, entrada } com o nome exato devolvido pela busca."

/**
 * Erro de ferramenta para exibir e gravar (`null` = mantém a mensagem original). Só a falha de validação do envelope
 * da proxy — a chamada que não chegou ao `execute` (`executed`), ou o erro de entrada inválida da SDK — vira o texto
 * fixo; o erro da execução da ferramenta real (ex.: MCP pedindo nova autorização) fica.
 */
export function proxyErrorText(toolName: string, toolCallId: string | undefined, executed: ReadonlySet<string>, error?: unknown): string | null {
    if (toolName !== OPEX_TOOL_EXECUTE) return null
    if (isInvalidToolInputError(error)) return PROXY_CALL_ERROR_TEXT
    return toolCallId && executed.has(toolCallId) ? null : PROXY_CALL_ERROR_TEXT
}

/** `InvalidToolInputError` da AI SDK (pelo marcador da classe, sem importar a SDK aqui). */
function isInvalidToolInputError(error: unknown): boolean {
    return !!error && typeof error === "object" && (error as { name?: unknown }).name === "AI_InvalidToolInputError"
}
