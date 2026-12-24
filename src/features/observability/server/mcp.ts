import { z } from "zod"
import { DomainError } from "@/lib/api/route"
import { loggerFor } from "@/lib/logger"
import { handleMcpBody, JSON_RPC_ERRORS, MCP_UNAUTHORIZED_CODE, mcpTextResult, type McpCallResult, type McpToolDescriptor } from "@/features/maddox-agent/mcp-protocol"
import { observabilityReadSchema } from "../schemas"
import { READ_TOOL_DESCRIPTION, READ_TOOL_NAME } from "../tool"
import { runObservabilityRead } from "./contract"
import { scopeOfAuthorization } from "./grants"
import type { ObservabilityScope } from "./scope"

/** MCP somente leitura da observabilidade: a mesma consulta da tela, limitada ao que a concessão permite. */

const log = loggerFor({ feature: "observability" })
const rpcError = (status: number, code: number, message: string) => Response.json({ jsonrpc: "2.0", id: null, error: { code, message } }, { status })

function descriptor({ projects, environments, from, to }: Extract<ObservabilityScope, { kind: "grant" }>): McpToolDescriptor {
    const { $schema: _schema, ...inputSchema } = z.toJSONSchema(observabilityReadSchema, { io: "input", unrepresentable: "any" }) as Record<string, unknown>
    return {
        name: READ_TOOL_NAME,
        title: "Ler a observabilidade",
        description: `${READ_TOOL_DESCRIPTION} Este acesso cobre: projetos ${projects.join(", ")}; ambientes ${environments.join(", ")}; de ${new Date(from).toISOString()} a ${new Date(to).toISOString()}.`,
        inputSchema,
        annotations: { readOnlyHint: true, destructiveHint: false },
    }
}

async function callTool(name: string, args: Record<string, unknown>, scope: Extract<ObservabilityScope, { kind: "grant" }>): Promise<McpCallResult> {
    if (name !== READ_TOOL_NAME) return mcpTextResult(`Ferramenta desconhecida: ${name}`, true)
    const input = observabilityReadSchema.safeParse(args)
    if (!input.success) return mcpTextResult(`Entrada inválida: ${input.error.issues.map(({ path, message }) => `${path.join(".") || "entrada"}: ${message}`).join("; ")}`, true)
    try {
        const result = await runObservabilityRead(input.data, scope)
        log.info({ grantId: scope.id, query: input.data.query, project: input.data.project, evidenceId: result.evidenceId }, "[observability] leitura pelo MCP")
        return mcpTextResult(result)
    } catch (error) {
        if (error instanceof DomainError) {
            log.info({ grantId: scope.id, query: input.data.query, project: input.data.project, code: error.code }, "[observability] leitura recusada no MCP")
            return mcpTextResult(`${error.code}: ${error.message}`, true)
        }
        log.error({ err: error, grantId: scope.id }, "[observability] falha no MCP")
        return mcpTextResult("Não foi possível ler a observabilidade agora.", true)
    }
}

export async function handleObservabilityMcpRequest(req: Request): Promise<Response> {
    const scope = await scopeOfAuthorization(req.headers.get("authorization"))
    if (!scope) return rpcError(401, MCP_UNAUTHORIZED_CODE, "Não autorizado")
    let body: unknown
    try {
        body = await req.json()
    } catch {
        return rpcError(400, JSON_RPC_ERRORS.parse, "JSON inválido")
    }
    const result = await handleMcpBody(body, { listTools: () => [descriptor(scope)], callTool: (name, args) => callTool(name, args, scope) })
    return result === null ? new Response(null, { status: 202 }) : Response.json(result)
}
