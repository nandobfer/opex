import { ok, validationError } from "@/lib/api/responses"
import { withRoute } from "@/lib/api/route"
import { calibrationStartSchema } from "@/features/sentinel-agent/schemas"
import { estimateCalibration } from "@/features/sentinel-agent/server/calibration"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** GET /api/sentinel/calibrations/preview-count?sampleSize&plans&deviations — estimativa do recorte antes de rodar. */
export const GET = withRoute(async ({ req }) => {
    const params = req.nextUrl.searchParams
    const parsed = calibrationStartSchema.safeParse({ sampleSize: Number(params.get("sampleSize") ?? 0), plans: params.get("plans") !== "false", deviations: params.get("deviations") !== "false" })
    if (!parsed.success) return validationError(parsed.error)
    return ok(await estimateCalibration(parsed.data))
})
