import { ok } from "@/lib/api/responses"
import { withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { cancelCalibration } from "@/features/sentinel-agent/server/calibration"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/sentinel/calibrations/[id]/cancel — pede o cancelamento da calibração em andamento. */
export const POST = withRoute<{ id: string }>(async ({ params }) => ok(await cancelCalibration(params.id, getLocalUser().id)))
