import type { ListToolsResult, MCPClient } from "@ai-sdk/mcp"
import type { IOpexMcpOauth } from "@/lib/db/models/Opex"
import { OPEX_MCP_CONNECT_TIMEOUT_MS, cleanMcpInputSchema, type OpexMcpToolInfo, type OpexMcpTransport } from "../../mcp"
import { createMcpOauthProvider, OpexMcpAuthRequiredError } from "./oauth-provider"
import { openText, patchMcpOauth } from "./oauth-store"
import { elicitationHandler } from "./approval"
import { mcpGuardedFetch } from "./guarded-fetch"

/**
 * Conexão com um MCP pela `@ai-sdk/mcp` (SOMENTE servidor; import sob demanda — o pacote é pesado e
 * só o turno do agente e o teste de conexão o usam).
 *
 * stdio: o processo roda DENTRO do servidor do Opex (container sem acesso ao host). O filho herda só
 * `PATH`, `HOME`, `USER`, `LOGNAME`, `SHELL` e `TERM` (regra da própria `@ai-sdk/mcp`) mais as
 * variáveis cadastradas — nunca as do Opex (banco, chave de criptografia…).
 *
 * Form elicitation (OPE-259): toda conexão declara `elicitation.form` (vai no `_meta` de cada chamada no protocolo
 * 2026-07-28 e no `initialize` dos servidores antigos), se apresenta como "Opex" (o Google usa o nome na pergunta do
 * card), pede os textos em pt-BR (`Accept-Language`) e registra o handler de `server/mcp/approval.ts`. Com OAuth, o
 * transporte usa o fetch com DNS fixado (a SDK exige no Node para renovar o token).
 */

/** Nome do cliente nas chamadas (`clientInfo`) e na pergunta dos cards do Google. */
export const MCP_CLIENT_NAME = "Opex"
export const MCP_CLIENT_CAPABILITIES = { elicitation: { form: {} } }
const ACCEPT_LANGUAGE = "pt-BR, pt;q=0.9, en;q=0.8"

/** Cabeçalhos do HTTP/SSE: `Accept-Language` em pt-BR, a menos que o cadastro defina outro. */
export function transportHeaders(headers: Record<string, string>): Record<string, string> {
    const custom = Object.keys(headers).some((key) => key.toLowerCase() === "accept-language")
    return custom ? headers : { "Accept-Language": ACCEPT_LANGUAGE, ...headers }
}

export interface McpConnection {
    transport: OpexMcpTransport
    url: string
    command: string
    args: string[]
    headers: Record<string, string>
    env: Record<string, string>
    /** OAuth (OPE-176): MCP salvo e o estado lido do banco; o token entra pelo `authProvider`. */
    oauth?: { serverId: string; state: IOpexMcpOauth | null }
}

/**
 * Falha de autorização: sem token, token recusado (401/403) ou login pedido pelo servidor. Só vale
 * para MCP com OAuth (com cabeçalhos, 401 é erro de configuração e segue como erro comum).
 */
export function isMcpAuthError(error: unknown): boolean {
    if (error instanceof OpexMcpAuthRequiredError) return true
    if (error instanceof Error && error.name === "UnauthorizedError") return true
    const message = error instanceof Error ? `${error.message} ${error.cause instanceof Error ? error.cause.message : ""}` : String(error)
    return /\b(401|403)\b|unauthori[sz]ed|forbidden|invalid_token|invalid_grant/i.test(message)
}

async function oauthProviderFor(oauth: NonNullable<McpConnection["oauth"]>) {
    if (!oauth.state || !openText(oauth.state.tokens)) {
        if (oauth.state) await patchMcpOauth(oauth.serverId, { status: "needs_auth" }).catch(() => undefined)
        throw new OpexMcpAuthRequiredError()
    }
    return createMcpOauthProvider(oauth.serverId, oauth.state, { mode: "headless" })
}

const MAX_TOOL_PAGES = 10

export function describeMcpError(error: unknown): string {
    const message = error instanceof Error ? error.message : String(error)
    const cause = error instanceof Error && error.cause instanceof Error ? ` (${error.cause.message})` : ""
    return `${message || "Falha desconhecida"}${cause}`.slice(0, 500)
}

export async function connectMcp(connection: McpConnection, options: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<MCPClient> {
    const timeoutMs = options.timeoutMs ?? OPEX_MCP_CONNECT_TIMEOUT_MS[connection.transport]
    const { createMCPClient } = await import("@ai-sdk/mcp")
    const transport =
        connection.transport === "stdio"
            ? new (await import("@ai-sdk/mcp/mcp-stdio")).StdioMCPTransport({ command: connection.command, args: connection.args, env: connection.env, stderr: "ignore" })
            : {
                  type: connection.transport,
                  url: connection.url,
                  headers: transportHeaders(connection.headers),
                  // Só com OAuth: MCPs internos por cabeçalho (Engramind, navegador) não passam pelo bloqueio de rede interna.
                  ...(connection.oauth ? { authProvider: await oauthProviderFor(connection.oauth), fetch: await mcpGuardedFetch(connection.url) } : {}),
              }
    const pending = createMCPClient({
        transport,
        clientName: MCP_CLIENT_NAME,
        version: process.env.APP_VERSION || "0.0.0",
        capabilities: MCP_CLIENT_CAPABILITIES,
        initializationOptions: { timeout: timeoutMs, ...(options.signal ? { signal: options.signal } : {}) },
    }).then(async (client) => {
        const { ElicitationRequestSchema } = await import("@ai-sdk/mcp")
        client.onElicitationRequest(ElicitationRequestSchema, elicitationHandler)
        return client
    })
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Sem resposta em ${Math.round(timeoutMs / 1000)} s`)), timeoutMs)
    })
    try {
        return await Promise.race([pending, timeout])
    } catch (error) {
        // Conectou depois do limite: fecha para não deixar processo ou conexão pendurados.
        void pending.then((client) => client.close()).catch(() => undefined)
        throw error
    } finally {
        clearTimeout(timer)
    }
}

/**
 * Lista devolvida com HTTP de erro: o Google já respondeu `tools/list` com 403 e o `result` JSON-RPC (a lista) no
 * corpo. A SDK transforma isso em erro com o corpo em `responseBody`; aqui a lista é aproveitada. Aceita JSON e SSE.
 */
export function toolsFromErrorBody(error: unknown): ListToolsResult | null {
    const body = error && typeof error === "object" ? (error as { responseBody?: unknown }).responseBody : undefined
    if (typeof body !== "string" || !body.trim()) return null
    const candidates = [body, ...body.split("\n").flatMap((line) => (line.startsWith("data:") ? [line.slice(5).trim()] : []))]
    for (const candidate of candidates) {
        try {
            const parsed = JSON.parse(candidate) as { result?: { tools?: unknown; nextCursor?: unknown } }
            const tools = parsed?.result?.tools
            if (Array.isArray(tools) && tools.every((tool) => tool && typeof tool === "object" && typeof (tool as { name?: unknown }).name === "string")) {
                return { tools: tools as ListToolsResult["tools"], ...(typeof parsed.result?.nextCursor === "string" ? { nextCursor: parsed.result.nextCursor } : {}) } as ListToolsResult
            }
        } catch {
            // não é JSON: tenta a próxima forma
        }
    }
    return null
}

async function listPage(client: MCPClient, cursor: string | undefined, signal?: AbortSignal): Promise<ListToolsResult> {
    try {
        return await client.listTools({ ...(cursor ? { params: { cursor } } : {}), options: signal ? { signal } : {} })
    } catch (error) {
        const listed = toolsFromErrorBody(error)
        if (listed) return listed
        throw error
    }
}

/** Todas as ferramentas do servidor (segue a paginação). */
export async function listMcpTools(client: MCPClient, signal?: AbortSignal): Promise<ListToolsResult> {
    let result = await listPage(client, undefined, signal)
    const tools = [...result.tools]
    for (let page = 1; result.nextCursor && page < MAX_TOOL_PAGES; page++) {
        result = await listPage(client, result.nextCursor, signal)
        tools.push(...result.tools)
    }
    return { ...result, tools, nextCursor: undefined }
}

/** Teto do esquema de entrada guardado no retrato (caracteres de JSON); acima disso o campo fica de fora. */
export const MCP_SNAPSHOT_SCHEMA_MAX = 32_000

/** Esquema de entrada limpo para o retrato, ou `undefined` quando passa do teto. */
export function snapshotInputSchema(schema: unknown): Record<string, unknown> | undefined {
    const cleaned = cleanMcpInputSchema(schema)
    return JSON.stringify(cleaned).length <= MCP_SNAPSHOT_SCHEMA_MAX ? cleaned : undefined
}

/**
 * Retrato enxuto exibido na tela (nome, título, descrição e anotações de risco). Com `schemas`, guarda também o
 * esquema de entrada (OPE-267: a busca das ferramentas sob demanda lê do retrato sem conectar); fora do DTO.
 */
export function toolInfosOf(definitions: ListToolsResult, options: { schemas?: boolean } = {}): OpexMcpToolInfo[] {
    return definitions.tools.map((tool) => {
        const inputSchema = options.schemas ? snapshotInputSchema(tool.inputSchema) : undefined
        return { ...toolInfoOf(tool), ...(inputSchema ? { inputSchema } : {}) }
    })
}

function toolInfoOf(tool: ListToolsResult["tools"][number]): OpexMcpToolInfo {
    return {
        name: tool.name.slice(0, 200),
        title: (tool.title ?? tool.annotations?.title ?? null)?.slice(0, 200) ?? null,
        description: (tool.description ?? "").slice(0, 4000),
        annotations: {
            ...(typeof tool.annotations?.readOnlyHint === "boolean" ? { readOnlyHint: tool.annotations.readOnlyHint } : {}),
            ...(typeof tool.annotations?.destructiveHint === "boolean" ? { destructiveHint: tool.annotations.destructiveHint } : {}),
        },
    }
}

export async function closeMcp(client: MCPClient | null | undefined): Promise<void> {
    await client?.close().catch(() => undefined)
}
