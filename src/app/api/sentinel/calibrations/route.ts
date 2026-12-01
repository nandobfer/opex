import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { calibrationStartSchema } from "@/features/sentinel-agent/schemas"
import { listCalibrations, startCalibration } from "@/features/sentinel-agent/server/calibration"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** GET /api/sentinel/calibrations — as 20 calibrações mais recentes (a interrompida pelo reinício vira falha). */
export const GET = withRoute(async () => ok(await listCalibrations()))

/** POST /api/sentinel/calibrations — inicia uma calibração { sampleSize, plans, deviations } (409 com outra em andamento). */
export const POST = withRoute(async ({ req }) => {
    const body = await parseBody(req, calibrationStartSchema)
    if (!body.ok) return body.response
    return ok(await startCalibration(body.data, getLocalUser().id))
})
