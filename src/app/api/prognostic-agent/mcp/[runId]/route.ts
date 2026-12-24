import { withRoute } from "@/lib/api/route"
import { handlePrognosticMcpRequest } from "@/features/prognostic-agent/server/mcp"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * POST /api/prognostic-agent/mcp/[runId] — MCP somente leitura de uma análise no host. Sem sessão de navegador: autenticado
 * pelo segredo da concessão da análise. Não faz parte da API pública por token.
 */
export const POST = withRoute<{ runId: string }>(async ({ req, params }) => handlePrognosticMcpRequest(req, params.runId))

/** GET/DELETE — transporte sem estado. */
export const GET = withRoute<{ runId: string }>(async () => new Response(null, { status: 405, headers: { Allow: "POST" } }))
export const DELETE = withRoute<{ runId: string }>(async () => new Response(null, { status: 405, headers: { Allow: "POST" } }))
