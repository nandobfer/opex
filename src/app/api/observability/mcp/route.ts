import { withRoute } from "@/lib/api/route"
import { handleObservabilityMcpRequest } from "@/features/observability/server/mcp"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * POST /api/observability/mcp — MCP somente leitura para uma sessão do OpenCode no host. Sem sessão de navegador:
 * autenticado pelo segredo de uma concessão temporária. Não faz parte da API pública por token.
 */
export const POST = withRoute(async ({ req }) => handleObservabilityMcpRequest(req))

/** GET/DELETE — transporte sem estado. */
export const GET = withRoute(async () => new Response(null, { status: 405, headers: { Allow: "POST" } }))
export const DELETE = withRoute(async () => new Response(null, { status: 405, headers: { Allow: "POST" } }))
