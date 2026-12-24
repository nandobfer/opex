import { z } from "zod"
import { handleMcpBody, JSON_RPC_ERRORS, MCP_UNAUTHORIZED_CODE, mcpTextResult, type McpToolDescriptor } from "@/features/maddox-agent/mcp-protocol"
import { scopeOfAuthorization } from "@/features/observability/server/grants"
import type { IPrognosticRun } from "@/lib/db/models/Prognostic"
import { loadRun, toolContextOf } from "./store"
import { runPrognosticTool, toolDefinitions } from "./tools"

/**
 * MCP temporário de uma análise no host. O segredo é o da concessão emitida para ela: vencido, revogado, de outra análise ou
 * depois do fim, não abre nada.
 */

const rpcError = (status: number, code: number, message: string) => Response.json({ jsonrpc: "2.0", id: null, error: { code, message } }, { status })

async function authorizedRun(runId: string, authorization: string | null): Promise<IPrognosticRun | null> {
    if (!/^[a-f0-9]{24}$/.test(runId)) return null
    const grant = await scopeOfAuthorization(authorization)
    if (!grant) return null
    const run = await loadRun(runId)
    if (!run || run.resources.grantId !== grant.id) return null
    return run.status === "analyzing" || run.status === "validating" ? run : null
}

export async function handlePrognosticMcpRequest(req: Request, runId: string): Promise<Response> {
    const run = await authorizedRun(runId, req.headers.get("authorization"))
    if (!run) return rpcError(401, MCP_UNAUTHORIZED_CODE, "Não autorizado")
    let body: unknown
    try {
        body = await req.json()
    } catch {
        return rpcError(400, JSON_RPC_ERRORS.parse, "JSON inválido")
    }
    const context = toolContextOf(run, req.signal)
    const listTools = (): McpToolDescriptor[] =>
        toolDefinitions(context).map(({ name, title, description, schema }) => {
            const { $schema: _schema, ...inputSchema } = z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }) as Record<string, unknown>
            return { name, title, description, inputSchema, annotations: { readOnlyHint: true, destructiveHint: false } }
        })
    const result = await handleMcpBody(body, {
        listTools,
        callTool: async (name, args) => {
            const { text, isError } = await runPrognosticTool(name, args, context)
            return mcpTextResult(text, isError)
        },
    })
    return result === null ? new Response(null, { status: 202 }) : Response.json(result)
}
