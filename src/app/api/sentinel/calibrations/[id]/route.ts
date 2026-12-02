import { ok } from "@/lib/api/responses"
import { withRoute } from "@/lib/api/route"
import { getCalibration } from "@/features/sentinel-agent/server/calibration"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** GET /api/sentinel/calibrations/[id] — uma calibração com o relatório. */
export const GET = withRoute<{ id: string }>(async ({ params }) => ok(await getCalibration(params.id)))
