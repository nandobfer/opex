import { ok } from "@/lib/api/responses"
import { withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { completeBootstrapFile } from "@/features/project-bootstrap/server/files"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/project-bootstraps/files/[id]/complete — confirma o PUT no Storage S3 (confere o objeto e o promove). Idempotente. */
export const POST = withRoute<{ id: string }>(async ({ params }) => ok(await completeBootstrapFile(params.id, getLocalUser().id)))
