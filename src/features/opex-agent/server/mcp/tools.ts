import type { CallToolResult, ListToolsResult, MCPClient } from "@ai-sdk/mcp"
import { createHash } from "node:crypto"
import { jsonSchema } from "ai"
import { z } from "zod"
import { loggerFor } from "@/lib/logger"
import { OPEX_MCP_CALL_TIMEOUT_MS, OPEX_MCP_TOOL_GROUP, cleanMcpInputSchema, isMcpToolName, mcpToolNames, mcpToolRisk, usesMcpOauth } from "../../mcp"
import type { IOpexMcpServer } from "@/lib/db/models/Opex"
import { loadClientOpexConfig } from "../client-config"
import type { OpexServerScope } from "../scope"
import { OpexToolError, type OpexTool, type OpexToolContext } from "../tools/define"
import { closeMcp, connectMcp, describeMcpError, isMcpAuthError, listMcpTools, toolInfosOf } from "./connect"
import { MCP_APPROVAL_MESSAGES, approvalDto, approvalFailureOf, isMissingCapability, serverHandlesApproval } from "../../mcp-approval"
import { McpApprovalPendingError, McpApprovalRequiredError, approvalErrorIn, withMcpApproval, type McpApprovalCallState } from "./approval"
import { loadEnabledMcpServers, mcpConnectionOf, recordMcpStatus } from "./service"

/**
 * Ferramentas dos MCPs no turno do Agente Opex (SOMENTE servidor). Conecta em paralelo aos MCPs
 * habilitados (no portal, só os liberados para o cliente), converte cada ferramenta em `OpexTool`
 * (card, confirmação, redação e corte de saída das ferramentas do app) e fecha as conexões no fim do
 * turno. Um MCP que falha fica de fora do turno com um aviso: nunca derruba o agente.
 */

const log = loggerFor({ module: "opex-agent-mcp" })
const MAX_DESCRIPTION = 1000

type ServerDoc = IOpexMcpServer & { _id: { toString(): string } }

export interface McpTurnTools {
    tools: OpexTool[]
    /** Ajuste de "Pede confirmação" pelo nome da ferramenta no modelo. */
    overrides: Record<string, boolean>
    /** Avisos para o agente (MCP indisponível neste turno). */
    notices: string[]
    close: () => Promise<void>
    /** MCPs do turno (catálogo das ferramentas sob demanda, OPE-267). */
    servers?: { id: string; slug: string; name: string; description: string }[]
}

const EMPTY: McpTurnTools = { tools: [], overrides: {}, notices: [], close: async () => undefined }

/** Erro mostrado no portal do cliente, sem detalhes da infraestrutura do dono. */
export function mcpClientError(name: string): string {
    return `MCP "${name}" indisponível no momento. Tente novamente mais tarde.`
}

type ContentItem = Record<string, unknown> & { type?: unknown }

function contentOf(result: CallToolResult): ContentItem[] {
    const content = (result as { content?: unknown }).content
    return Array.isArray(content) ? (content as ContentItem[]) : []
}

const str = (value: unknown) => (typeof value === "string" ? value : "")

/** Conteúdo devolvido pelo MCP em formato enxuto para o modelo. */
export function mcpResultForModel(result: CallToolResult): unknown {
    if ("toolResult" in result) return result.toolResult
    const content = contentOf(result).map((item) => {
        switch (item.type) {
            case "text":
                return str(item.text)
            case "image":
            case "audio":
                return `[${item.type === "image" ? "imagem" : "áudio"} ${str(item.mimeType)} omitido]`
            case "resource": {
                const resource = (item.resource ?? {}) as Record<string, unknown>
                return typeof resource.text === "string" ? { uri: str(resource.uri), text: resource.text } : { uri: str(resource.uri), note: "conteúdo binário omitido" }
            }
            case "resource_link":
                return { uri: str(item.uri), name: str(item.name) }
            default:
                return item
        }
    })
    const structured = (result as { structuredContent?: unknown }).structuredContent
    if (structured !== undefined) return { structuredContent: structured, content }
    return content.length === 1 ? content[0] : content
}

function errorText(result: CallToolResult): string {
    const text = contentOf(result)
        .map((item) => (item.type === "text" ? str(item.text) : ""))
        .filter(Boolean)
        .join("\n")
    return text.slice(0, 2000) || "O MCP devolveu erro sem mensagem"
}

/**
 * Impressão da conexão que emite um pedido de aprovação (OPE-259): MCP, endereço, transporte e a autorização OAuth
 * vigente. Trocar a URL, o MCP ou reautorizar (outra conta) muda a impressão e invalida os cards abertos.
 */
export function approvalBindingOf(server: Pick<ServerDoc, "_id" | "url" | "transport"> & { oauth?: { authorizedAt?: Date | string | null } | null }): string {
    const authorizedAt = server.oauth?.authorizedAt ? new Date(server.oauth.authorizedAt).toISOString() : ""
    return createHash("sha256").update([server._id.toString(), server.url ?? "", server.transport, authorizedAt].join("|")).digest("hex").slice(0, 32)
}

const APPROVAL_FAILURES = new Set(["denied", "admin_block", "missing_capability", "unsupported", "challenge_changed", "option_unavailable"])

/** Código estável de uma falha (sem o texto do servidor): status HTTP, código JSON-RPC ou o tipo do erro. */
function errorKindOf(error: unknown): string {
    for (let current: unknown = error, depth = 0; current && depth < 5; current = (current as { cause?: unknown }).cause, depth++) {
        const record = current as { statusCode?: unknown; code?: unknown }
        if (typeof record.statusCode === "number") return `http_${record.statusCode}`
        if (typeof record.code === "number") return `rpc_${record.code}`
    }
    return error instanceof OpexToolError ? "tool_error" : error instanceof Error ? error.name || "error" : "error"
}

/**
 * Converte as ferramentas de um MCP em ferramentas do agente. `client` é a conexão aberta ou, nas ferramentas sob
 * demanda (OPE-267), quem a abre na primeira chamada.
 */
export function mcpOpexTools(server: ServerDoc, client: MCPClient | (() => Promise<MCPClient>), definitions: ListToolsResult): { tools: OpexTool[]; overrides: Record<string, boolean> } {
    const clientOf = typeof client === "function" ? client : async () => client
    const id = server._id.toString()
    const names = mcpToolNames(
        server.slug,
        definitions.tools.map((tool) => tool.name),
    )
    const overrides: Record<string, boolean> = {}
    const tools = definitions.tools.map((definition): OpexTool => {
        const name = names.get(definition.name)!
        const risk = mcpToolRisk(definition.annotations)
        const confirm = server.confirmations?.[definition.name]
        if (typeof confirm === "boolean") overrides[name] = confirm
        const title = definition.title ?? definition.annotations?.title ?? definition.name
        const inputJsonSchema = definition.inputSchema ? cleanMcpInputSchema(definition.inputSchema) : undefined
        const serverApproval = server.transport !== "stdio" && serverHandlesApproval(server.url)
        const binding = approvalBindingOf(server)
        return {
            name,
            group: OPEX_MCP_TOOL_GROUP,
            label: `${server.name} · ${title}`,
            description: `[MCP ${server.name}] ${definition.description ?? title}`.slice(0, MAX_DESCRIPTION),
            risk,
            // "Altera" pede confirmação por padrão; o ajuste da ferramenta no cadastro do MCP vence.
            ...(risk === "write" ? { confirmByDefault: true } : {}),
            mcpServerId: id,
            ...(serverApproval ? { serverApproval: true } : {}),
            input: z.record(z.string(), z.unknown()) as z.ZodType<unknown>,
            modelInputSchema: jsonSchema(inputJsonSchema ?? { type: "object" }),
            ...(inputJsonSchema ? { inputJsonSchema } : {}),
            summarize: () => `Executar "${title}" no MCP ${server.name}`,
            execute: async (input: unknown, context: OpexToolContext) => {
                const startedAt = Date.now()
                const args = (input ?? {}) as Record<string, unknown>
                const base = { mcp: server.slug, tool: definition.name, sessionId: context.sessionId, scope: context.scope?.kind ?? "owner", inputChars: JSON.stringify(args).length }
                // Aprovação pedida pelo servidor (OPE-259): o modo vem do turno; sem modo, só "Permitir uma vez".
                const approval: McpApprovalCallState = { ...(context.mcpApproval ?? { mode: "auto" }), mcp: server.name, rounds: 0, outcome: null }
                // Só a decisão (enum, `asked`…) vai para o log: nunca o desafio, o `requestState` nem os argumentos.
                const logged = () => (approval.outcome ? { approval: approval.outcome } : {})
                try {
                    // Resposta de um card: só pela mesma conexão e conta que emitiram o pedido.
                    const expected = context.mcpApproval?.mode === "answer" ? context.mcpApproval.expected : undefined
                    if (expected?.binding && expected.binding !== binding) {
                        approval.outcome = "challenge_changed"
                        throw new OpexToolError(MCP_APPROVAL_MESSAGES.challengeChanged(server.name))
                    }
                    const connected = await clientOf()
                    const result = await withMcpApproval(approval, () =>
                        connected.callTool({ name: definition.name, arguments: args, options: { timeout: OPEX_MCP_CALL_TIMEOUT_MS, maxTotalTimeout: OPEX_MCP_CALL_TIMEOUT_MS, ...(context.signal ? { signal: context.signal } : {}) } }),
                    )
                    if ((result as { isError?: boolean }).isError) {
                        const failure = approvalFailureOf(result)
                        if (failure) approval.outcome = failure
                        throw new OpexToolError(
                            failure === "denied"
                                ? MCP_APPROVAL_MESSAGES.denied(server.name)
                                : failure === "admin_block"
                                  ? MCP_APPROVAL_MESSAGES.adminBlock(server.name)
                                  : approval.outcome === "unsupported"
                                    ? MCP_APPROVAL_MESSAGES.unsupportedForm(server.name)
                                    : `MCP ${server.name}: ${errorText(result)}`,
                        )
                    }
                    log.info({ ...base, ...logged(), durationMs: Date.now() - startedAt, ok: true }, "[opex-mcp] chamada de ferramenta")
                    return mcpResultForModel(result)
                } catch (error) {
                    const own = error instanceof OpexToolError ? error : approvalErrorIn(error)
                    if (own instanceof McpApprovalRequiredError) {
                        log.info({ ...base, ...logged(), durationMs: Date.now() - startedAt, ok: false }, "[opex-mcp] chamada de ferramenta aguarda aprovação")
                        throw new McpApprovalPendingError(approvalDto(server, definition.name, own.challenge, binding))
                    }
                    if (!own && isMissingCapability(error)) approval.outcome = "missing_capability"
                    const message =
                        own?.message ??
                        (approval.outcome === "missing_capability"
                            ? MCP_APPROVAL_MESSAGES.missingCapability(server.name)
                            : approval.outcome === "unsupported"
                              ? MCP_APPROVAL_MESSAGES.unsupportedForm(server.name)
                              : `MCP ${server.name}: ${describeMcpError(error)}`)
                    // MCP que pede aprovação (ou chamada que passou por uma): o texto do erro pode trazer detalhes do pedido
                    // (assunto, destinatários) ou o corpo HTTP; o log leva só um código estável.
                    // Falha da aprovação (negação, bloqueio…) ou o tipo do erro; a resposta dada (`ALLOW_ONCE`…) vai em `approval`.
                    const errKind = approval.outcome && APPROVAL_FAILURES.has(approval.outcome) ? approval.outcome : errorKindOf(error)
                    const failure = serverApproval || approval.outcome !== null ? { errKind } : { err: message }
                    log.info({ ...base, ...logged(), durationMs: Date.now() - startedAt, ok: false, ...failure }, "[opex-mcp] chamada de ferramenta")
                    // Portal: o detalhe (endereço interno, corpo de 401/403…) fica só no log do dono; negação e bloqueio do
                    // administrador seguem, porque o agente precisa parar (não têm detalhe da infraestrutura).
                    const decided = approval.outcome === "denied" || approval.outcome === "admin_block"
                    // O código segue com o erro: os logs de quem chamou (turno do chat, ação confirmada) registram só ele.
                    throw new OpexToolError(context.scope?.kind === "client" && !decided ? mcpClientError(server.name) : message, `mcp_${errKind}`)
                }
            },
        }
    })
    return { tools, overrides }
}

/** MCPs que entram no turno: no dono, todos os habilitados; no portal, os liberados para o cliente. */
async function serversFor(scope: OpexServerScope): Promise<ServerDoc[]> {
    if (scope.kind === "owner") return loadEnabledMcpServers()
    const config = await loadClientOpexConfig(String(scope.actor.client._id))
    return loadEnabledMcpServers(config.enabledMcpServers)
}

interface Connected {
    server: ServerDoc
    client: MCPClient
    definitions: ListToolsResult
}

async function connectServer(server: ServerDoc, signal?: AbortSignal): Promise<Connected> {
    const client = await connectMcp(mcpConnectionOf(server), signal ? { signal } : {})
    try {
        return { server, client, definitions: await listMcpTools(client, signal) }
    } catch (error) {
        await closeMcp(client)
        throw error
    }
}

/** Conecta aos MCPs do turno; falhas viram avisos e ficam registradas na situação do MCP. */
export async function loadMcpTools(scope: OpexServerScope, signal?: AbortSignal, options: { serverIds?: readonly string[] } = {}): Promise<McpTurnTools> {
    const all = await serversFor(scope).catch((error: unknown) => {
        log.warn({ err: error }, "[opex-mcp] falha ao ler os MCPs")
        return [] as ServerDoc[]
    })
    // Agentes rotineiros (OPE-130): só os MCPs liberados na configuração do agente.
    const allowed = options.serverIds ? new Set(options.serverIds) : null
    const servers = allowed ? all.filter((server) => allowed.has(server._id.toString())) : all
    if (!servers.length) return EMPTY
    const settled = await Promise.allSettled(servers.map((server) => connectServer(server, signal)))
    const clients: MCPClient[] = []
    const tools: OpexTool[] = []
    const overrides: Record<string, boolean> = {}
    const notices: string[] = []
    const used = new Set<string>()
    settled.forEach((outcome, index) => {
        const server = servers[index]
        const id = server._id.toString()
        if (outcome.status === "rejected") {
            const message = describeMcpError(outcome.reason)
            const authRequired = usesMcpOauth(server) && isMcpAuthError(outcome.reason)
            log.warn({ mcp: server.slug, transport: server.transport, err: message, authRequired }, "[opex-mcp] MCP indisponível no turno")
            // No portal, o aviso é genérico: o erro completo fica no log e na situação do MCP (tela do dono).
            const reason = scope.kind === "client" ? "" : authRequired ? " (autorização OAuth necessária: o dono precisa clicar em Autorizar no cadastro do MCP)" : ` (${message})`
            notices.push(`MCP "${server.name}" indisponível neste turno${reason}; as ferramentas dele não estão disponíveis — avise o usuário se ele pedir algo desse MCP.`)
            void recordMcpStatus(id, { error: message, authRequired })
            return
        }
        clients.push(outcome.value.client)
        void recordMcpStatus(id, { error: null, tools: toolInfosOf(outcome.value.definitions, { schemas: true }) })
        const converted = mcpOpexTools(server, outcome.value.client, outcome.value.definitions)
        for (const tool of converted.tools) {
            if (used.has(tool.name)) continue
            used.add(tool.name)
            tools.push(tool)
        }
        Object.assign(overrides, converted.overrides)
    })
    return { tools, overrides, notices, close: async () => void (await Promise.all(clients.map((client) => closeMcp(client)))) }
}

/** Definições de um MCP a partir do retrato gravado (sem conectar). */
export function definitionsFromSnapshot(server: Pick<ServerDoc, "tools">): ListToolsResult {
    return {
        tools: (server.tools ?? []).map((info) => ({
            name: info.name,
            ...(info.title ? { title: info.title } : {}),
            description: info.description,
            annotations: info.annotations,
            // Sem o esquema no retrato, a busca lê pela conexão do turno (`loadSchema`).
            inputSchema: (info.inputSchema ?? undefined) as ListToolsResult["tools"][number]["inputSchema"],
        })),
    } as ListToolsResult
}

export interface LazyMcpTurnTools extends McpTurnTools {
    /** Esquema de uma ferramenta cujo retrato não tem o esquema (abre a conexão do servidor no turno). */
    loadSchema: (tool: OpexTool) => Promise<Record<string, unknown> | null>
}

/**
 * Ferramentas dos MCPs SEM conectar (ferramentas sob demanda, OPE-267, D8): o pool vem do retrato gravado em
 * `opex_mcp_servers.tools`, e a conexão só abre na primeira chamada (ou leitura de esquema) daquele servidor — uma por
 * servidor no turno, fechada no fim. MCP sem retrato (nunca sincronizado) conecta já, como no modo completo.
 */
export async function loadMcpToolsLazy(scope: OpexServerScope, signal?: AbortSignal, options: { serverIds?: readonly string[] } = {}): Promise<LazyMcpTurnTools> {
    const all = await serversFor(scope).catch((error: unknown) => {
        log.warn({ err: error }, "[opex-mcp] falha ao ler os MCPs")
        return [] as ServerDoc[]
    })
    const allowed = options.serverIds ? new Set(options.serverIds) : null
    const servers = allowed ? all.filter((server) => allowed.has(server._id.toString())) : all
    const unsynced = servers.filter((server) => !server.tools?.length)
    const eager = unsynced.length ? await loadMcpTools(scope, signal, { serverIds: unsynced.map((server) => server._id.toString()) }) : EMPTY
    const connections = new Map<string, Promise<Connected>>()
    const connect = (server: ServerDoc): Promise<Connected> => {
        const id = server._id.toString()
        let pending = connections.get(id)
        if (!pending) {
            pending = connectServer(server, signal).then(
                (connected) => {
                    void recordMcpStatus(id, { error: null, tools: toolInfosOf(connected.definitions, { schemas: true }) })
                    return connected
                },
                (error: unknown) => {
                    const message = describeMcpError(error)
                    const authRequired = usesMcpOauth(server) && isMcpAuthError(error)
                    log.warn({ mcp: server.slug, transport: server.transport, err: message, authRequired }, "[opex-mcp] MCP indisponível no turno")
                    void recordMcpStatus(id, { error: message, authRequired })
                    connections.delete(id)
                    throw new OpexToolError(
                        scope.kind === "client" ? mcpClientError(server.name) : authRequired ? `MCP "${server.name}" precisa de autorização OAuth: o dono precisa clicar em Autorizar no cadastro do MCP.` : `MCP "${server.name}" indisponível: ${message}`,
                        "mcp_unavailable",
                    )
                },
            )
            connections.set(id, pending)
        }
        return pending
    }
    const tools: OpexTool[] = [...eager.tools]
    const overrides: Record<string, boolean> = { ...eager.overrides }
    const used = new Set(tools.map((tool) => tool.name))
    const serverOf = new Map<string, ServerDoc>()
    for (const server of servers) {
        if (!server.tools?.length) continue
        serverOf.set(server._id.toString(), server)
        const converted = mcpOpexTools(server, async () => (await connect(server)).client, definitionsFromSnapshot(server))
        // O retrato só serve para descobrir a ferramenta: risco, confirmação e aprovação saem da definição vigente.
        const resolveCurrent = (name: string) => async (): Promise<OpexTool | null> => {
            const connected = await connect(server)
            return mcpOpexTools(server, connected.client, connected.definitions).tools.find((item) => item.name === name) ?? null
        }
        for (const tool of converted.tools) {
            if (used.has(tool.name)) continue
            used.add(tool.name)
            tools.push({ ...tool, resolveCurrent: resolveCurrent(tool.name) })
        }
        Object.assign(overrides, converted.overrides)
    }
    const loadSchema = async (tool: OpexTool): Promise<Record<string, unknown> | null> => {
        const server = tool.mcpServerId ? serverOf.get(tool.mcpServerId) : undefined
        if (!server) return null
        const connected = await connect(server).catch(() => null)
        if (!connected) return null
        const names = mcpToolNames(
            server.slug,
            connected.definitions.tools.map((item) => item.name),
        )
        const definition = connected.definitions.tools.find((item) => names.get(item.name) === tool.name)
        return definition ? cleanMcpInputSchema(definition.inputSchema) : null
    }
    const close = async () => {
        await eager.close()
        const opened = await Promise.allSettled(connections.values())
        await Promise.all(opened.map((outcome) => (outcome.status === "fulfilled" ? closeMcp(outcome.value.client) : undefined)))
    }
    const listed = servers.map((server) => ({ id: server._id.toString(), slug: server.slug, name: server.name, description: server.description ?? "" }))
    return { tools, overrides, notices: eager.notices, close, loadSchema, servers: listed }
}

/**
 * Ferramenta de MCP para executar uma ação confirmada depois do turno: reconecta só aos MCPs cujo
 * prefixo bate com o nome e devolve a ferramenta e o `close`. `null` quando o MCP foi desabilitado,
 * excluído, deixou de estar liberado ao cliente ou não tem mais a ferramenta.
 */
export async function resolveMcpTool(name: string, scope: OpexServerScope): Promise<{ tool: OpexTool; close: () => Promise<void> } | null> {
    if (!isMcpToolName(name)) return null
    const candidates = (await serversFor(scope)).filter((server) => name.startsWith(`mcp_${server.slug}_`))
    for (const server of candidates) {
        const connected = await connectServer(server).catch((error: unknown) => {
            log.warn({ mcp: server.slug, err: describeMcpError(error) }, "[opex-mcp] MCP indisponível na ação confirmada")
            throw new OpexToolError(scope.kind === "client" ? mcpClientError(server.name) : `MCP "${server.name}" indisponível: ${describeMcpError(error)}`)
        })
        const tool = mcpOpexTools(server, connected.client, connected.definitions).tools.find((item) => item.name === name)
        if (tool) return { tool, close: () => closeMcp(connected.client) }
        await closeMcp(connected.client)
    }
    return null
}

/** O MCP da ferramenta segue habilitado e (no portal) liberado ao cliente? */
export async function mcpServerAllowed(serverId: string, scope: OpexServerScope): Promise<boolean> {
    const servers = await serversFor(scope)
    return servers.some((server) => server._id.toString() === serverId)
}
