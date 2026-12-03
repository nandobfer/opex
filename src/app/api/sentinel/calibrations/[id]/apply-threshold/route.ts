import { ok } from "@/lib/api/responses"
import { parseBody, withRoute } from "@/lib/api/route"
import { getLocalUser } from "@/lib/local-user"
import { applyThresholdSchema } from "@/features/sentinel-agent/schemas"
import { applyCalibrationThreshold } from "@/features/sentinel-agent/server/calibration"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * POST /api/sentinel/calibrations/[id]/apply-threshold { threshold, execution } — "Usar como limiar da triagem" ou
 * "… da conferência" (OPE-248): grava só o limiar daquela execução no padrão global das centrais.
 */
export const POST = withRoute<{ id: string }>(async ({ req, params }) => {
    const body = await parseBody(req, applyThresholdSchema)
    if (!body.ok) return body.response
    return ok(await applyCalibrationThreshold(params.id, body.data.threshold, body.data.execution, getLocalUser().id))
})
