import { ok } from "@/lib/api/responses"
import { withRoute } from "@/lib/api/route"
import { exportAccounts } from "@/features/opencode-accounts/server/transfer"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST — JSON das contas do OpenCode (igual ao `opencode auth export`, com segredos), só sob pedido do dono. */
export const POST = withRoute(async () => ok(await exportAccounts(), { headers: { "Cache-Control": "no-store" } }))
